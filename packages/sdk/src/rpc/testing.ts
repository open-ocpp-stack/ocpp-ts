// What a simulator or a test peer does on a nominal session, and a product never does:
// take, send and answer messages that validation refuses, and write or take any text
// (ADR 0023). The engine is that of `/rpc`: a session has no other mode.
export { claimFrames, onInvalidCall, sendRaw, submitUnchecked } from "./session.js";
export { noReply, uncheckedCallError, uncheckedResponse } from "./unchecked-reply.js";
export type { NoReply, UncheckedReply } from "./unchecked-reply.js";
export type { InvalidCallContext } from "./handlers.js";
export type { ReceivedFrame } from "./messages.js";
export type { RawFailure, RawReceipt, UncheckedOperation } from "./operations.js";
