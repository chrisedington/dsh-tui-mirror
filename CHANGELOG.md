# Changelog

All notable changes to DSH Mirror are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and this project uses [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added

- Initial terminal mirror for DSH Web Host sessions built with OpenTUI + React.
- Passive session follow with live assistant streaming, reasoning, tool calls/results, notices, and projections.
- Prompt forwarding with queue/steer modes, optimistic echo, cancellation, history paging, and reconnect handling.
- Session sidebar, searchable session picker, command palette, help screen, todos/goal/context panels, read-only mode, and light/dark/auto themes.
- Self-start: without `--url`, the mirror runs `dsh web`, reads its launch URL, and stops it on quit. `--port` and `--open` configure it.
- **Copy launch URL** palette command, for opening the same DSH in a browser or a second mirror.
- Runs on Node.js 26.4+ as well as Bun, and ships as one npm package, `dsh-tui-mirror`.
- Optional `dsh-mirror rex` launcher with token handoff that avoids storing the launch URL in Rex pane commands.
- UI-free `@dsh-mirror/core` client and transcript model, an in-memory mock DSH Host, unit/integration tests, and opt-in live DSH smoke test.
