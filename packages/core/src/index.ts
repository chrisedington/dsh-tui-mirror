export { DshClient, createDshClient } from './client.ts'
export type { DshClientOptions, ListSessionsOptions, PromptOptions } from './client.ts'
export { DshAuthError, DshDisconnectedError, DshError, DshRemoteError, isDshError } from './errors.ts'
export type { DshErrorCode } from './errors.ts'
export { apiUrl, buildConnectUrl, launchUrlOf, parseDshTarget, redactTokens, redactUrl } from './launch-url.ts'
export type { DshTarget } from './launch-url.ts'
export {
  SessionModel,
  asArray,
  asNumber,
  asRecord,
  asString,
  consumeFollowStream,
  contentToText,
  formatClock,
  isOrdinarySession,
  parseGoal,
  parseTodos,
  readProjectionMetadata,
  sessionAddressOf,
  summarizeToolArguments,
} from './transcript.ts'
export type { ProjectionMetadata, SessionInit } from './transcript.ts'
export { DshTransport } from './transport.ts'
export type { DshTransportOptions } from './transport.ts'
export type * from './types.ts'
