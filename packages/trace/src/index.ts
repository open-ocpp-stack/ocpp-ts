/**
 * Open OCPP Trace records from the messages that the SDK observes.
 *
 * Two functions, one per source: `traceMessage` for the `message-observed`
 * events of an endpoint or a session, OCPP-J or SOAP, and
 * `traceObservation` for the wire inspector of a passive relay. Both are
 * pure: no I/O, no state, and only types of the SDK. Subscribing,
 * buffering and writing belong to the application.
 */

export type {
  TraceCall,
  TraceCallError,
  TraceCallResult,
  TraceError,
  TraceRecord,
} from "./format.js";
export { traceMessage } from "./message.js";
export type { ObservedMessage, TraceSource } from "./message.js";
export { traceObservation } from "./observation.js";
export type { TraceOptions, TraceResult, UntraceableReason } from "./result.js";
