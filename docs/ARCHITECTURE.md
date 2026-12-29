# Architecture

DSH Mirror is a thin terminal front end for an existing DeepSeek Harness Web Host. It is split into two packages so the protocol and transcript logic stay reusable by other front ends.

```text
┌──────────────────────────── packages/tui (dsh-mirror) ─────────────────────────────┐
│  cli.tsx ── config.ts ── host.ts (own DSH process) ── rex.ts (optional launcher)    │
│     │                                                                                │
│  app.tsx ── OpenTUI React components (Header, Sidebar, Timeline, Composer, modals)  │
│     │                 ▲ useSyncExternalStore                                         │
│  controller.ts ───────┘  connection lifecycle, selection, follow/reconnect, toasts  │
└───────────────┬───────────────────────────────────────────────▲──────────────────────┘
                │ DshClient / SessionModel                       │ immutable snapshots
┌───────────────▼──────────────── packages/core (@dsh-mirror/core) ───────────────────┐
│  client.ts ── high-level list / projections / follow / prompt / cancel / history    │
│  transport.ts ── token exchange, cookie, unary RPC, multiplexed WebSocket streams   │
│  transcript.ts ── SessionModel: durable events + assistant frames + optimistic echo │
│  launch-url.ts / types.ts / errors.ts                                               │
└───────────────┬──────────────────────────────────────────────────────────────────────┘
                │ HTTP + WebSocket (localhost or public DSH Web Host)
┌───────────────▼──────────────────────────────────────────────────────────────────────┐
│  DSH Web Host: /connect, /api/session/*, /api/remote.mux                              │
│  Owns sessions, agents, model calls, tools, persistence, approvals, UI events        │
└──────────────────────────────────────────────────────────────────────────────────────┘
```

## Design goals

- **Pure proxy.** The mirror never runs an agent loop, calls a model, executes tools, creates sessions, or writes session data. DSH remains the single owner of state and behavior.
- **Passive observation by default.** Following uses `session/follow` without `activate`, so attaching to a cold session does not resume it or claim its writer.
- **One normal input path.** Prompts and cancellations call the same Host endpoints used by the DSH Web UI. There is no side channel into a session.
- **No frontend lock-in.** `@dsh-mirror/core` has no React, OpenTUI, or terminal dependencies.
- **Honest failure modes.** Authentication failures are fatal and actionable; transport failures retry automatically with backoff; protocol errors surface as typed errors.

## `@dsh-mirror/core`

### `launch-url.ts`

`parseDshTarget()` turns the `dsh web:` URL into a directory `baseUrl`, WebSocket `muxUrl`, and optional token. The token is stripped from every display URL and never logged. Public deployments with path prefixes and HTTPS are supported.

### `transport.ts`

`DshTransport` owns one API Peer and one authenticated WebSocket connection:

1. `GET <base>/connect?token=…&interactions=answer` returns a `302` to `./api/remote.mux` and sets an HTTP-only API cookie. The token exchange uses `redirect: "manual"`; the cookie is kept in memory only.
2. The WebSocket to `<base>/api/remote.mux` is opened with that cookie.
3. Unary calls are `POST <base>/api/<namespace>/<method>` with a Connection envelope:

   ```json
   { "type": "client-request", "rpcId": "uuid", "method": "session/prompt", "payload": { "args": { "request": {} } } }
   ```

   Successful responses carry `{ type: "server-response", rpcId, result: { ok: true, value } }`; Remote failures become `DshRemoteError` with their stable code.

4. Logical streams are multiplexed over the same WebSocket. The client sends `{ type: "open", streamId, endpoint, payload }` and receives `item`, `error`, and `end` frames. Closing the generator sends `cancel`.
5. When the socket closes, all active stream queues fail with `DshDisconnectedError`; the Host revokes the API cookie, so recovery must exchange the token again for a fresh cookie.

There is one physical socket per client, matching DSH's single-socket rule for an API Peer. The mock Host in `packages/core/test/helpers/mock-dsh.ts` implements this same contract and is the reference fixture for tests.

### `client.ts`

`DshClient` is the high-level API:

| Method                                  | Host endpoint(s)                               | Notes                                                                               |
| --------------------------------------- | ---------------------------------------------- | ----------------------------------------------------------------------------------- |
| `connect()` / `reconnect()` / `close()` | `POST /connect` + WS upgrade                   | Fresh API Peer on reconnect                                                         |
| `listSessions()`                        | `session/list`, optional `session/projections` | Enrichment runs with bounded concurrency; individual failures never hide other rows |
| `getProjections()`                      | `session/projections`                          | Titles, todos, goals, model, token usage, context pressure                          |
| `getState()`                            | `session/state`                                | Passive running/queue state; never activates                                        |
| `follow()`                              | `session/follow` stream                        | Omits `activate`; includes `assistantStream: true`                                  |
| `loadOlder()`                           | `session/events`                               | Backwards, turn-aligned page before the window's first seq                          |
| `prompt()`                              | `session/prompt`                               | Client-minted `requestId`, text content, `queue`/`steer` mode                       |
| `cancel()`                              | `session/cancel`                               | Asks DSH to stop the active turn; queued input is kept                              |

Requests use the documented Gateway argument names (`request`, or `_request` for `session/list`) and no extra fields, so strict Host schemas stay happy.

### `transcript.ts`

`SessionModel` is a framework-agnostic, reactive projection of one session. Feed it `session/follow` frames and read immutable `SessionViewSnapshot` objects.

**Durable events** become timeline items:

| Event                                        | Mirror behavior                                                                                                                                                                                                        |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `user/message`                               | Human, goal, and agent-relay messages render as message blocks; approval/policy/directory/job notices render as notices; runtime context, skill catalog, time context, PTC mode, and instruction injections are hidden |
| `assistant/message`                          | Committed reasoning + text blocks; tool-call blocks are rendered from `tool/call` events instead                                                                                                                       |
| `tool/call` / `tool/result`                  | Paired by `callId`, status from `isError`, duration from event timestamps                                                                                                                                              |
| `turn/start` / `turn/end`                    | Running state plus warning/error notices for cancelled, blocked, interrupted, failed, or max-token endings                                                                                                             |
| `session/title`, `todo/write`, `goal/change` | Update live metadata and the sidebar                                                                                                                                                                                   |
| `command/run` / `command/done`               | Compact command notice                                                                                                                                                                                                 |
| Everything else                              | Stored in the seen-seq set, otherwise ignored (safe for DSH's merge-extensible event vocabulary)                                                                                                                       |

**Snapshots and streaming** use separate paths. A snapshot rebuilds the accumulator; `assistant-stream` frames maintain a transient buffer of ordered `reasoning`, `text`, and `tool-call` blocks. The buffer is replaced on `block-end`, cleared when the durable `assistant/message` lands, or cleared on `end`/abandonment. This is why live text appears immediately without duplicating committed messages.

**Optimistic echo.** `addPendingPrompt()` appends a local user item with the same `requestId` sent to DSH. When the durable `user/message` carrying that `source.rpcId` arrives, the echo disappears and the durable message takes its place. A failed submission removes the echo. Pending prompts survive a reconnect snapshot if their durable message has not arrived yet.

**History paging.** `prependRecords()` runs older records through an isolated accumulator, prepends unseen items, and updates `firstSeq`/`hasMore`. Replaying the same page is a no-op.

## `dsh-tui-mirror` (TUI package)

### Controller

`MirrorController` is a small finite-state machine with an external store:

- **starting → connected**: connect with exponential backoff (0.5s → 8s) for transport errors; fail immediately for bad tokens/config.
- **connected → reconnecting**: a follow stream loss or failed RPC triggers one deduplicated `recoverConnection()` loop. After a fresh API Peer is established, the follow loop reopens and a new snapshot replaces the transcript. Pending prompts are reconciled from the snapshot.
- **connected → error (fatal)**: bad launch tokens and configuration errors need a fresh URL; the UI explains that DSH's token rotates on restart.
- **Session switching** aborts the old follow stream and creates a fresh `SessionModel`, so snapshots never bleed between sessions.
- **List reconciliation**: polling every 15 seconds (or `Ctrl+R`) refreshes rows and titles without changing the active session. If the active session disappears, the controller selects the next available one.
- **Input policy**: subagent addresses are always read-only; `--read-only` disables prompt and cancel; `steer` is only sent while a turn is running, otherwise the prompt is queued.

The controller owns no React state. The TUI consumes it through `useSyncExternalStore(controller.subscribe, controller.getSnapshot)`.

### Rendering

OpenTUI React is the only renderer dependency:

- `app.tsx` owns layout, global keyboard handling, modals, and focus routing.
- `ui/Timeline.tsx` renders Markdown (with syntax highlighting), reasoning blocks, tool cards, and notices inside a native `scrollbox` with sticky-bottom following.
- `ui/Sidebar.tsx` wraps a keyboard `select` plus todos/goal/workspace cards. It appears at widths ≥ 100 columns.
- `ui/Composer.tsx` uses a multi-line textarea with custom key bindings: Enter submits, Shift+Enter inserts a newline, and the editor grows to eight lines.
- `ui/CommandPalette.tsx` and `ui/SessionPicker.tsx` are fixed-window lists with filter inputs and deterministic result windows (`commands.ts`).
- `ui/Help.tsx`, `ui/ErrorView.tsx`, and `ui/Header.tsx` cover onboarding, fatal errors, and status.

On narrow terminals, `Ctrl+B` and the palette's `Switch session…` entry open the same picker, because there is no room for the sidebar.

### Starting DSH (`host.ts`)

Without a launch URL, `DshHostProcess` runs `dsh web --no-open` from the `@deepseek-ai/dsh` package through npx, and waits for the `dsh web: http://…/?token=…` line. `nextHostState()` owns every transition:

| State      | Leaves on                                                      | To                                |
| ---------- | -------------------------------------------------------------- | --------------------------------- |
| `starting` | the launch line, a stop (user or 5 minute timeout), or an exit | `ready`, `stopping`, or `crashed` |
| `ready`    | a stop, or an exit                                             | `stopping` or `crashed`           |
| `stopping` | the exit, which a `SIGKILL` guarantees after an 8 second grace | `stopped`                         |

- npx runs in the home directory and only DSH runs in the workspace. A checkout's own `.npmrc` or `node_modules` therefore cannot replace DSH.
- DSH runs in its own process group. A stop signals only npx, which forwards it, because DSH treats a second signal as “skip cleanup and exit now”. The group is force-killed only after the grace period.
- Quitting, `SIGINT`, `SIGTERM` and `SIGHUP` (a closed terminal) all stop DSH. Only a `SIGKILL` of the mirror can leave it running.
- DSH keeps its default port, so a second one fails instead of silently splitting your sessions across two writers. The error offers `--url` and `--port 0`.
- If DSH exits by itself, the mirror quits with the reason. A restarted DSH has a new token, so the old connection cannot recover.

### CLI and the Rex launcher

`cli.tsx` parses arguments with a dependency-free parser, then lazy-loads the OpenTUI stack only when launching the interactive mirror. `--help`, `--version`, and `rex` stay fast.

The optional Rex path is deliberately outside the proxy protocol. Without a launch URL, the pane simply starts DSH itself. With one:

1. `rex.ts` creates a private temp directory and an empty handoff file.
2. It asks Rex to open a window running `dsh-mirror --url-file <handoff> …`. Non-secret flags are passed normally.
3. After Rex confirms the window, the launcher atomically publishes the launch URL into the handoff file.
4. The pane polls for a non-empty file, reads it, unlinks it, and continues. The launcher waits for the file to disappear, then removes the directory.

The launch token never appears in the Rex pane command argument list or environment and is not persisted by Rex. See [integrations/rex/README.md](../integrations/rex/README.md).

## Compatibility

DSH is pre-1.0. The implementation targets **0.4.0-rc.1** and the Web Host protocol described above. The risky seams are projection keys, event `data` shapes, and Gateway argument naming. Both the mock Host fixture and the opt-in live smoke test make those seams explicit and easy to update.

## Testing strategy

- **Pure units:** URL parsing/redaction, transcript reduction, streaming assembly, prompt echo reconciliation, history paging, argument parsing, filtering, formatting.
- **Mock Host integration:** real HTTP + WebSocket protocol against `createMockDshServer`, covering auth rejection, enrichment, follow snapshots, streamed frames, paging, prompt/cancel receipts, reconnect, and subagent addresses.
- **Controller integration:** the TUI state machine against the mock Host, including pending prompts, read-only/subagent guards, preference toggles, refresh, selection, and fatal auth.
- **Opt-in live smoke:** `DSH_MIRROR_E2E_URL=… bun run test:e2e` follows a real session snapshot and checks the passive stream path.
- **Manual UI checks:** run `bun run mock` and `bun run dev -- --url …`, or launch inside Rex and inspect with `rex capture`.
