# DSH Mirror × Rex (optional)

[Rex](https://www.superlogical.com/rex/docs/) is a persistent terminal multiplexer: sessions live on a Rex server, survive app disconnects, and can be reached from other clients. DSH Mirror works in any terminal, and it also ships an optional Rex launcher that opens the mirror as a saved tab.

## Open a mirror tab

```sh
dsh-mirror rex                                           # starts DSH in the new tab
dsh-mirror rex --url 'http://127.0.0.1:3080/?token=…'    # follows a running DSH
```

Or from a checkout without linking the binary:

```sh
bun run build
bun packages/tui/dist/cli.js rex --url 'http://127.0.0.1:3080/?token=…'
```

All ordinary mirror flags work with `rex`:

```sh
dsh-mirror rex \
  --url "$DSH_MIRROR_URL" \
  --session 'release checklist' \
  --cwd "$PWD" \
  --theme auto \
  --read-only
```

What happens:

1. The launcher asks Rex to create a new tab named **DSH Mirror** in the current Rex session (or the session named by `REX_BLOCK`/Rex defaults), running the mirror from the requested working directory.
2. If you pass a launch URL, it is a secret, so it is **not** put in the Rex command line or environment. Rex would save those with the terminal. Instead the launcher makes a private temp directory, passes only its path as `--url-file`, and atomically writes the URL after Rex confirms the tab. The pane reads and unlinks the file, then the launcher removes the directory. The handoff normally lasts well under a second.
3. Rex prints the window and pane ids. The mirror keeps running in that Rex tab on the Rex server, so it survives Rex client reconnects like any other pane. Closing the tab closes the mirror. DSH keeps running if you passed its URL, and stops if the mirror started it.
4. If the mirror fails, the tab stays open with the reason until you press Enter.

Requirements:

- `rex` CLI on `PATH` and a running Rex server with the target Rex client connected.
- Rex's Remote Control setting is only needed for Rex client actions; the launcher uses `rex window new`, which does not require it.
- Linux, macOS, and other Unix-like hosts. On Windows, use the direct launch below.

## Direct launch inside Rex

If you would rather manage the secret yourself—for example, your login shell already exports `DSH_MIRROR_URL`—launch the mirror directly in a new tab or split:

```sh
# New tab
rex window new 'DSH Mirror' -c "$PWD" --env DSH_MIRROR_URL -- dsh-mirror

# Beside the current pane
rex split -b "$REX_BLOCK" --split=right --ratio 40 --env DSH_MIRROR_URL -- dsh-mirror
```

Two cautions:

- Rex saves `--env NAME` values with the terminal. Exporting `DSH_MIRROR_URL` in the shell that invokes Rex and copying it with `--env DSH_MIRROR_URL` therefore persists the launch token in Rex's terminal state until the pane is closed. Use the handoff launcher above if that matters.
- Passing `--url` on the pane command line has the same persistence issue. Rex records the pane's launch command so it can restore sessions.

## Reading a mirror pane from other agents

Because the mirror is a normal Rex pane, Rex's CLI/API can inspect or drive it:

```sh
rex capture -b '<pane-id>' --trim          # current screen and scrollback
rex send -b '<pane-id>' 'Review the diff'  # type into the composer
rex send-key -b '<pane-id>' enter          # submit
rex send-key -b '<pane-id>' ctrl+p         # open the command palette
```

The mirror uses the alternate screen, so `rex capture` returns what is currently visible. Use `Ctrl+O` inside the mirror to load older transcript history into view before capturing further back.

## Why not a Rex browser block?

Rex blocks are terminals; there is no webview block or “attach to DSH session” primitive. Rex is an excellent host for the mirror and a persistent place to keep it, while DSH Mirror supplies the actual live session client. It does not change Rex, DSH, or any Rex configuration file.
