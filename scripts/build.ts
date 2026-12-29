#!/usr/bin/env bun
/** Compile both workspace packages to plain ESM with declarations and rewrite `.ts` imports. */
import { spawnSync } from 'node:child_process'
import { chmodSync, existsSync, rmSync } from 'node:fs'
import { join } from 'node:path'

const root = join(import.meta.dir, '..')
const tsc = join(root, 'node_modules', 'typescript', 'bin', 'tsc')
if (!existsSync(tsc)) {
  process.stderr.write('typescript is not installed. Run `bun install` first.\n')
  process.exit(1)
}

for (const workspace of ['packages/core', 'packages/tui']) {
  const dist = join(root, workspace, 'dist')
  rmSync(dist, { recursive: true, force: true })
  const config = join(root, workspace, 'tsconfig.build.json')
  const result = spawnSync(process.execPath, [tsc, '-p', config], { cwd: root, stdio: 'inherit' })
  if (result.status !== 0) process.exit(result.status ?? 1)
}

const cli = join(root, 'packages/tui/dist/cli.js')
chmodSync(cli, 0o755)
process.stdout.write('Built @dsh-mirror/core and dsh-mirror into packages/*/dist.\n')
