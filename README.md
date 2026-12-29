<div align="center">

# ◆ DSH Mirror

**A pure-proxy terminal client for [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) sessions.**

Watch and drive the same DSH sessions you use in the browser, from a fast terminal UI built with [OpenTUI](https://opentui.com).

DSH stays the only agent. No second model loop. No copied transcript. No local database.

</div>

![DSH Mirror terminal preview](docs/preview.svg)

## What it is

DSH Mirror attaches to a running DSH Web Host, follows a session's existing live stream, and forwards prompts through DSH's own prompt API. It is a terminal _front end_ to DSH—not another harness, and not a bridge that re-implements one.

- **Live transcript** — user prompts, streamed assistant text, reasoning, tool calls, tool results, cancellations, failures, and command notices.
- **Real input** — type a prompt, queue it or steer a running turn, and cancel a turn; DSH admits and runs it exactly as it would a prompt from the Web UI.
- **Session browser** — switch between ordinary DSH sessions, search by title/path/id, and view subagent transcripts read-only.
- **History on demand** — load older transcript pages without leaving the terminal.
- **Context at a glance** — titles, running indicator, todos, goals, workspace, model, and context pressure live in the sidebar.
- **Read-only mode** — remove prompt and cancel actions entirely for pure observation.
- **Quality-of-life** — optimistic prompt echo, reasoning/tool-output toggles, OSC 52 clipboard copy, responsive layout, and an in-app shortcut reference.
- **Optional Rex add-on** — `dsh-mirror rex` opens the mirror in a new persistent [Rex](https://www.superlogical.com/rex/docs/) tab without putting your launch token in the pane command line or environment.

## Why a standalone TUI?

OpenCode and Pi are excellent terminal agents, but their sessions are owned by their own agent loops. Neither exposes a “follow this external session and forward my input to it” mode, so mirroring DSH inside either would mean patching or intercepting that agent. A small dedicated client keeps the proxy promise clean: DSH owns the session, and this process only reads DSH's stream and calls DSH's normal prompt/cancel endpoints.

The UI is built with **OpenTUI + React**, the same modern native terminal stack used by today's terminal coding tools. OpenTUI gives DSH Mirror real layout, scrollboxes, Markdown rendering, selection, and fast 30 fps streaming without hand-rolling a terminal renderer.

There is also a version in the Blood language, as one small native program that needs no Node.js itself: [dsh-mirror-blood](https://github.com/chrisedington/dsh-mirror-blood). It has [a comparison of the two](https://github.com/chrisedington/dsh-mirror-blood#two-mirrors).

## Quick start

You need [Node.js](https://nodejs.org) **26.4 or newer** (or [Bun](https://bun.sh) 1.3.14+). DSH itself also needs Node.js.

```sh
npx dsh-tui-mirror
```

That is all. The mirror starts DSH for you (`npx @deepseek-ai/dsh web`), reads the address and token it prints, and opens your most recent session. The first run downloads DSH, which can take a minute. When you quit, it stops the DSH it started; your sessions are kept.

To install the `dsh-mirror` command for good:

```sh
npm install -g dsh-tui-mirror
dsh-mirror
```

> The package is **`dsh-tui-mirror`** and the command is `dsh-mirror`. The npm package named `dsh-mirror` is an unrelated project.

### Follow a DSH that is already running

Copy the complete URL from its `dsh web:` startup line, including `?token=…`:

```sh
dsh-mirror --url 'http://127.0.0.1:3080/?token=…'
```

DSH keeps running when you quit. Its URL changes whenever DSH restarts, so relaunch the mirror with the new one.

If DSH was started by another mirror, get the URL there with `Ctrl+P` → **Copy launch URL**. The same URL opens DSH in your browser.

### Run from a checkout

```sh
bun install
bun run dev                 # from source
bun run package             # build release/dsh-tui-mirror-<version>.tgz
npm install -g ./release/dsh-tui-mirror-0.1.1.tgz
```

### Try it without DSH

A realistic in-memory mock Host ships with the repo, including streaming replies, tool calls, history paging, subagents, and todos:

```sh
# Terminal 1
bun run mock

# Terminal 2 — use the exact URL printed by `bun run mock`
bun run dev -- --url 'http://127.0.0.1:<port>/?token=mock-token'
```

## Use it with Rex

**Rex is optional.** DSH Mirror runs in any terminal. If you use Rex, its launcher can open the mirror as a first-class saved tab:

```sh
dsh-mirror rex                                           # starts DSH too
dsh-mirror rex --url 'http://127.0.0.1:3080/?token=…'    # follows a running DSH
```

This asks Rex to open a new **DSH Mirror** window running the mirror. If you pass a launch URL, it goes through a short-lived `0700`/`0600` handoff directory and is never embedded in the Rex command line, pane environment, or saved pane command. The handoff is deleted as soon as the pane consumes it. See [integrations/rex/README.md](integrations/rex/README.md) for details and direct-launch alternatives.

## Usage

```text
dsh-mirror [options]
dsh-mirror rex [options]
```

| Option                | Description                                                      |
| --------------------- | ---------------------------------------------------------------- |
| `-u, --url <url>`     | Follow a running DSH (its `dsh web:` URL, including `?token=…`)  |
| `--token <token>`     | Launch token when your URL does not include one                  |
| `--port <port>`       | Port for the DSH it starts; `0` picks a free one                 |
| `--open`              | Also open the browser UI of the DSH it starts                    |
| `-s, --session <ref>` | Session id, unique id prefix, or title fragment to follow        |
| `-r, --read-only`     | Start with prompt and cancel actions disabled                    |
| `--cwd <path>`        | Prefer sessions from this directory (default: current directory) |
| `--theme <mode>`      | `dark`, `light`, or `auto` (default: `dark`)                     |
| `--no-reasoning`      | Start with assistant reasoning hidden                            |
| `--verbose-tools`     | Start with full tool arguments and output                        |
| `--show-subagents`    | Include subagent sessions in the sidebar                         |
| `-h, --help`          | Show help                                                        |
| `-v, --version`       | Print the version                                                |

Environment fallbacks: `DSH_MIRROR_URL` (preferred), `DSH_URL`, `DSH_WEB_URL`, `DSH_MIRROR_TOKEN`, `DSH_MIRROR_THEME`.

Without a URL, the mirror starts DSH itself.

By default the mirror opens the most recent session from the current directory, falling back to the most recent session overall.

### Keys

| Key              | Action                                                     |
| ---------------- | ---------------------------------------------------------- |
| `Enter`          | Send the prompt to DSH                                     |
| `Shift+Enter`    | Insert a newline in the composer                           |
| `Ctrl+P`         | Command palette                                            |
| `Ctrl+B` / `Tab` | Browse sessions (`↑`/`↓` browse, `Enter` open, `Esc` back) |
| `Ctrl+O`         | Load one older page of transcript history                  |
| `Ctrl+R`         | Refresh the DSH session list                               |
| `Ctrl+T`         | Show or hide assistant reasoning                           |
| `Ctrl+E`         | Collapse or expand tool arguments and output               |
| `Ctrl+G`         | Jump to the newest transcript item                         |
| `PgUp` / `PgDn`  | Scroll the transcript                                      |
| `Ctrl+C`         | Cancel the running turn; press twice when idle to quit     |
| `Esc`            | Close a dialog or leave the session sidebar                |

On terminals narrower than 100 columns, such as a phone, `Ctrl+B` opens a searchable session picker in place of the sidebar. You can also tap or click a session there.

## What “pure proxy” means here

1. **DSH is the source of truth.** The mirror calls `session/follow` passively (without `activate`), so selecting a cold session does not resume it or take ownership of its Agent.
2. **No local agent loop.** The mirror has no model SDK, tool executor, or transcript database. It never calls an LLM directly.
3. **Input uses DSH's normal path.** Prompts go to DSH's `session/prompt` endpoint with a client-minted request id and a queue/steer mode. Cancellation uses `session/cancel`. Both are the same APIs the Web UI uses.
4. **DSH is only ever run, never replaced.** Without `--url`, the mirror runs the published `dsh web` command as a child process and talks to it over the same API. It stops that process when you quit, and never touches a DSH it did not start.
5. **No transcript writes.** The mirror does not edit session files, call `session/create`, or run slash commands. Its only disk-adjacent behavior is the optional Rex launcher's short-lived token handoff described below.
6. **Disconnecting changes nothing.** Closing a mirror that follows a running DSH closes one API connection; DSH sessions keep running.

Read [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the protocol and module design, and [SECURITY.md](SECURITY.md) for the launch-token model.

## Repository layout

```text
packages/
  core/                 @dsh-mirror/core (bundled into the npm package) — DSH transport, client, transcript model
  tui/                  dsh-tui-mirror — OpenTUI React app, controller, CLI, Rex launcher
integrations/
  rex/                  optional Rex add-on notes and recipes
docs/                   architecture, design notes, preview asset
scripts/                build script, mock DSH Host launcher
.github/                CI, issue and PR templates
```

The core package is deliberately UI-free: a future web, mobile, or editor front end can reuse `DshClient` and `SessionModel` directly.

## Development

```sh
bun install
bun run check          # typecheck + lint + tests
bun run format         # Prettier
bun run build          # compile packages/core/dist and packages/tui/dist
bun run package        # build the installable release/*.tgz
bun run mock           # in-memory DSH Web Host for demos and UI work
```

The test suite runs against an in-memory mock Host and needs no DSH installation, credentials, or network access. To smoke-test against a real DSH Web Host:

```sh
DSH_MIRROR_E2E_URL='http://127.0.0.1:3080/?token=…' bun run test:e2e
```

See [CONTRIBUTING.md](CONTRIBUTING.md) for development workflow, [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for internals, and [CHANGELOG.md](CHANGELOG.md) for release history.

## Compatibility & limits

- Built and verified against **DSH 0.4.0-rc.1** and its Web Host session protocol. DSH is pre-1.0, so a future release may change projections or event payloads; protocol tests live in [packages/core/test](packages/core/test).
- The mirror starts DSH itself on macOS and Linux. On Windows, run `dsh web` and pass its URL.
- DSH lets one process write to a session at a time. With two DSHs running, prompt a session from the one that has it open.
- The mirror does not read DSH's on-disk session store, and it does not connect to the Desktop app's private IPC.
- Images and file attachments appear as compact placeholders; the composer currently forwards text prompts.
- Subagent transcripts are read-only; prompts must be sent to an ordinary parent session.
- Reconnecting uses the current DSH process launch token. If DSH itself restarts, relaunch the mirror with the new launch URL.

## License

[MIT](LICENSE) © DSH Mirror contributors. Not affiliated with DeepSeek. “DeepSeek Harness” and “DeepSeek” are names of their respective owners.
