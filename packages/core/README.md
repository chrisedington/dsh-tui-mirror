# @dsh-mirror/core

UI-free client and transcript projection for DeepSeek Harness Web Host sessions. It powers the `dsh-mirror` terminal app and can be reused by other front ends.

## Usage

```ts
import { DshClient, SessionModel, sessionAddressOf } from '@dsh-mirror/core'

const client = new DshClient('http://127.0.0.1:3080/?token=…')
await client.connect()

const sessions = await client.listSessions()
const target = sessions[0]!
const model = new SessionModel({
  sessionId: target.sessionId,
  address: sessionAddressOf(target),
  title: target.title,
  projectionValues: target.projectionValues,
})

const abort = new AbortController()
model.subscribe(() => console.log(model.getSnapshot().items.length, 'items'))
for await (const frame of client.follow(sessionAddressOf(target), {}, abort.signal)) {
  model.applyFrame(frame)
}

// Forward a prompt through DSH's normal admission path:
await client.prompt(target.sessionId, 'Summarize the failing test', { mode: 'queue' })
```

`follow()` omits `activate`, so it passively observes without resuming a cold session. `prompt()` and `cancel()` use the same Host endpoints as the DSH Web UI. The package never calls a model or writes a transcript.

## API surface

- `DshClient` / `createDshClient()` — connect, reconnect, list enriched sessions, read projections/state, follow, load older history, prompt, cancel.
- `SessionModel` — reactive, immutable snapshots of one session's transcript, streaming buffer, todos/goal/context metadata, and optimistic prompt echo.
- `DshTransport` — lower-level authenticated HTTP RPC + WebSocket stream mux.
- `parseDshTarget()`, `buildConnectUrl()`, `redactUrl()` — token-safe URL handling.
- Typed `timeline`, `session`, and error types.

## Errors

- `DshAuthError` — invalid/expired launch token; requires a fresh URL.
- `DshDisconnectedError` — transport loss or credential rejection; reconnect exchanges the token for a fresh API Peer.
- `DshRemoteError` — DSH returned a stable Remote error code, e.g. `session/not-found`.
- `DshError` with `DSH_CONFIG`, `DSH_HTTP`, or `DSH_PROTOCOL` for configuration, transport, and malformed-response faults.

## Testing

`bun test packages/core` runs pure unit tests plus protocol integration tests against the in-memory mock Host. See the repository root for the optional live DSH smoke test.

MIT licensed.
