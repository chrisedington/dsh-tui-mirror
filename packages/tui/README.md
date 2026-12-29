# dsh-tui-mirror

Pure-proxy terminal mirror for DeepSeek Harness sessions, built with [OpenTUI](https://opentui.com) + React. It follows DSH's live session stream, renders prompts/replies/reasoning/tools, and forwards prompts and cancellations through DSH's own API. DSH stays the only agent; the terminal owns no model loop and writes no transcript data.

```sh
npx dsh-tui-mirror                 # starts DSH, then follows your latest session

npm install -g dsh-tui-mirror      # or install the `dsh-mirror` command
dsh-mirror --url 'http://127.0.0.1:3080/?token=…'   # follow a DSH that is already running

# optional Rex add-on
dsh-mirror rex
```

Without `--url`, the mirror runs `npx @deepseek-ai/dsh web` and stops it again when you quit. Your sessions are kept. A DSH it did not start is never stopped.

The launch token stays in memory; the Rex launcher uses a short-lived private handoff file instead of embedding it in saved pane commands. Selecting a cold session uses passive follow and does not resume it. Subagent transcripts are read-only.

## Options

| Option                                                    | Description                                               |
| --------------------------------------------------------- | --------------------------------------------------------- |
| `-u, --url <url>`                                         | Full DSH launch URL, including `?token=…`                 |
| `--token <token>`                                         | Token when the URL has none                               |
| `--port <port>`                                           | Port for the DSH it starts; `0` picks a free one          |
| `--open`                                                  | Also open the browser UI of the DSH it starts             |
| `-s, --session <ref>`                                     | Session id, id prefix, or title fragment                  |
| `-r, --read-only`                                         | Disable prompt and cancel actions                         |
| `--cwd <path>`                                            | Prefer sessions from this directory                       |
| `--theme <mode>`                                          | `dark`, `light`, or `auto`                                |
| `--no-reasoning` / `--verbose-tools` / `--show-subagents` | Initial view preferences                                  |
| `rex` subcommand                                          | Open the mirror in a new Rex window when Rex is available |

Environment fallbacks: `DSH_MIRROR_URL` (preferred), `DSH_URL`, `DSH_WEB_URL`, `DSH_MIRROR_TOKEN`, `DSH_MIRROR_THEME`.

## Keys

`Enter` send · `Shift+Enter` newline · `Ctrl+P` command palette · `Ctrl+B`/`Tab` session sidebar · `Ctrl+O` load older history · `Ctrl+R` refresh sessions · `Ctrl+T` reasoning · `Ctrl+E` tool detail · `Ctrl+G` latest · `PgUp`/`PgDn` scroll · `Ctrl+C` cancel, then twice to quit · `Esc` close dialog.

On terminals narrower than 100 columns the sidebar is hidden; use `Ctrl+P → Switch session…` for the searchable picker.

Run `dsh-mirror --help` for flags and environment variables. From a source checkout, use `bun run dev -- --url …` or `bun run build` followed by `bun packages/tui/dist/cli.js`.

Requires Node.js 26.4+ or Bun 1.3.14+ (verified against DSH 0.4.0-rc.1). Full architecture, contribution, and security documentation live in the source repository. MIT licensed.
