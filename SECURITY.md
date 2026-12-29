# Security policy

## Reporting a vulnerability

Please do not open a public issue for a vulnerability that could expose DSH sessions, launch tokens, or local APIs. Use the repository's private vulnerability reporting / security advisory channel, or contact the maintainers directly. Include affected versions, reproduction steps, and the impact you believe is possible. We will acknowledge reports as quickly as we can and coordinate disclosure.

## The DSH launch URL is a secret

`dsh web` prints a URL containing a per-process launch token (`?token=…`). That token can be exchanged for owner-level API access to the DSH Host, including sending prompts and cancelling turns. Treat the complete URL like a password:

- Do not paste it into issues, logs, screenshots, shell histories you share, or commits.
- Prefer passing it through `DSH_MIRROR_URL` or a quoted `--url` argument. Avoid putting it in scripts that are committed or shared.
- If you suspect it leaked, stop DSH and start it again. The launch token rotates on every DSH start; the old value stops working.

## How DSH Mirror handles credentials

- The launch token and exchanged API cookie live only in memory in the Node/Bun process.
- Tokens are removed from parsed base URLs and display strings. Error messages point to the launch URL without echoing its token.
- HTTP calls and the WebSocket use the API cookie issued by DSH's `/connect` endpoint. The cookie is never written to disk by the mirror.
- The mirror makes no network requests except to the DSH base URL. Without `--url` it also runs `npx -y @deepseek-ai/dsh web`, which downloads DSH from npm if it is not cached. npx runs from your home directory, so a project's `.npmrc` or `node_modules` cannot substitute another program.
- The URL of a DSH the mirror starts is read from that process's output and kept in memory. Error messages that quote DSH's output have tokens removed.
- **Copy launch URL** in the command palette puts the full URL, token included, on your clipboard. Nothing else in the mirror reveals it.
- `--read-only` removes prompt and cancel actions; selecting sessions and loading history use passive reads.

### Rex launcher handoff

`dsh-mirror rex` avoids embedding the secret in Rex's saved pane command and environment. It briefly writes the launch URL to a `0600` file inside a freshly created `0700` directory under the system temp directory. The pane reads and deletes the file, and the launcher removes the directory after the handoff (or after a 15 second timeout). On systems where the temp directory is untrusted or not private, use the direct pane launch with your own environment handling instead.

## Scope

The trust boundary is the DSH installation and its authenticated API. Anyone who can read your environment or process memory can likely read the launch token, so protect the local account and the terminal session itself. The mirror does not defend against a compromised local DSH Host; it trusts the Host's payloads for display and forwards input to the Host's normal admission paths.

The mirror does not send telemetry, run analytics, or load remote content. Markdown rendering is terminal text; images referenced by DSH appear as placeholders, not fetched content.
