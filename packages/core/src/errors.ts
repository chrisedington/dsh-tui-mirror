/** Typed failures surfaced by the mirror client. */

export type DshErrorCode = 'DSH_CONFIG' | 'DSH_AUTH' | 'DSH_DISCONNECTED' | 'DSH_HTTP' | 'DSH_PROTOCOL' | 'DSH_REMOTE'

export class DshError extends Error {
  constructor(
    message: string,
    readonly code: DshErrorCode,
    options?: { cause?: unknown; details?: Record<string, JsonValueLike> },
  ) {
    super(message, options?.cause === undefined ? undefined : { cause: options.cause })
    this.name = 'DshError'
    if (options?.details !== undefined) this.details = options.details
  }

  readonly details?: Record<string, JsonValueLike>
}

type JsonValueLike = unknown

/** The Host rejected the launch token or API credential. Retrying the same token will not help. */
export class DshAuthError extends DshError {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, 'DSH_AUTH', options)
    this.name = 'DshAuthError'
  }
}

/** A Remote RPC returned `{ ok: false }` with a stable DSH error code. */
export class DshRemoteError extends DshError {
  constructor(
    readonly remoteCode: string,
    message: string,
    readonly remoteDetails?: unknown,
  ) {
    super(message, 'DSH_REMOTE', { details: { remoteCode } })
    this.name = 'DshRemoteError'
  }
}

/** The physical WebSocket was closed or a stream ended unexpectedly. Reconnecting with a fresh credential fixes this. */
export class DshDisconnectedError extends DshError {
  constructor(message = 'The connection to DSH was closed. Reconnect to continue mirroring.') {
    super(message, 'DSH_DISCONNECTED')
    this.name = 'DshDisconnectedError'
  }
}

export function isDshError(error: unknown): error is DshError {
  return error instanceof DshError
}
