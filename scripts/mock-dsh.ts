#!/usr/bin/env bun
/** Run a local mock DSH Host for UI development without a real DSH installation. */
import { createMockDshServer } from '../packages/core/test/helpers/mock-dsh.ts'

const mock = await createMockDshServer({ token: 'mock-token', responseDelayMs: 180 })
process.stdout.write(
  `Mock DSH is running. Open the mirror with:\n\n  bun run dev -- --url '${mock.url}'\n\nPress Ctrl+C to stop.\n`,
)
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    void mock.close().finally(() => process.exit(0))
  })
}
