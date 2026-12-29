# Contributing to DSH Mirror

Thanks for helping make DSH Mirror better! Bug reports, protocol updates, UX improvements, and documentation fixes are all welcome.

## Ground rules

- Keep the proxy pure: no local agent loop, model calls, tool execution, transcript persistence, or session creation in the mirror.
- Never log, print, commit, or paste a real DSH launch URL or API cookie. Use the mock Host or a disposable DSH home in tests and screenshots.
- Preserve passive follow semantics (`activate` must stay omitted unless a future, explicitly documented feature changes the contract).
- Be kind; see [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md).

## Development setup

Requirements to develop (users only need Node.js 26.4+): [Bun](https://bun.sh) 1.3.14+ and Git.

```sh
bun install
bun run check       # typecheck + lint + tests
bun run mock        # start the in-memory DSH Host
bun run dev -- --url 'http://127.0.0.1:<port>/?token=mock-token'
```

The mock Host prints the exact URL to use. It serves a realistic session with older history, tool calls, a subagent, todos, and a streaming auto-responder.

Other useful commands:

```sh
bun run build          # compile both packages into packages/*/dist
bun run format         # format with Prettier
bun run format:check   # CI formatting check
bun test packages/core # one package or file
bun run test:e2e       # opt-in real DSH smoke test (requires DSH_MIRROR_E2E_URL)
```

For a real DSH smoke test, copy the launch URL from a running `dsh web`:

```sh
DSH_MIRROR_E2E_URL='http://127.0.0.1:3080/?token=…' bun run test:e2e
```

## Where things live

- `packages/core/src/launch-url.ts` — token-safe URL handling.
- `packages/core/src/transport.ts` — authenticated HTTP + multiplexed WebSocket transport.
- `packages/core/src/client.ts` — high-level DSH API methods.
- `packages/core/src/transcript.ts` — event/stream to timeline projection.
- `packages/tui/src/controller.ts` — connection/session state machine.
- `packages/tui/src/app.tsx` + `ui/` — OpenTUI React front end.
- `packages/tui/src/host.ts` — starts and stops the mirror's own `dsh web` process (explicit state table).
- `packages/tui/src/rex.ts` — optional Rex launcher and secret handoff.
- `packages/core/test/helpers/mock-dsh.ts` — protocol fixture shared by tests and the demo.

More detail is in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Changing protocol handling

DSH is pre-1.0 and may add or change event payloads. When adapting to a new DSH version:

1. Capture a minimal, non-sensitive example (rephrase personal prompts; never include real tokens).
2. Add or update a fixture in the mock Host and a focused test in `packages/core/test/transcript.test.ts` or `client.test.ts`.
3. Prefer tolerate-and-ignore for unknown event types and fields; unknown events must never break the mirror.
4. Update `docs/ARCHITECTURE.md` if the wire contract or projection rules change.
5. Run `bun run check`, `bun run build`, and the opt-in live smoke test against the DSH version you support.

## Pull requests

- Keep changes focused and explain user-visible behavior, tradeoffs, and how you tested them.
- Add tests for new logic. UI-only changes should include a before/after capture or a short description of manual verification.
- Run `bun run check && bun run format:check && bun run build` before opening the PR.
- Update [CHANGELOG.md](CHANGELOG.md) for user-visible additions and fixes.
- By contributing, you agree that your contributions are licensed under the [MIT License](LICENSE).

## Releasing (maintainers)

1. Update versions in the root and workspace `package.json` files and move the changelog's Unreleased entries into a dated version.
2. Run `bun run check && bun run format:check && bun run build`.
3. Run `bun run package`, install the resulting `release/*.tgz` in an empty folder, and start it once.
4. Publish that file: `npm publish ./release/dsh-tui-mirror-<version>.tgz`. Do not run `npm publish` inside `packages/tui`: npm packs the bundled `@dsh-mirror/core` workspace link incorrectly.
5. Tag the release and attach the changelog entry.
