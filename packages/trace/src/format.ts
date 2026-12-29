// The record of Open OCPP Trace v1.1, as this package writes it: the fields of
// schema/trace-v1.schema.json (open-ocpp-trace/specification). It is declared
// here and not taken from the Trace SDK, so that this package has no
// dependency: ADR 0025. A record is a `TraceRecord` of that SDK too.

/** The version of the format that the records have. */
export const SCHEMA_VERSION = "1.1";

/** What a CALLERROR says. An absent field is unknown. */
export interface TraceError {
  code?: string;
  description?: string;
  details?: unknown;
}

interface TraceFields {
  schemaVersion: string;
  /** RFC 3339 date-time. */
  timestamp: string;
  transport: "json" | "soap";
  direction: "cp-to-csms" | "csms-to-cp";
  ocppVersion?: string;
  chargePointId?: string;
  connectorId?: number;
  messageId?: string;
  payload?: unknown;
  /** The message as it was on the wire. */
  raw?: string;
  /** The extensions of a producer: this package writes `meta.ocppTs`. */
  meta?: Record<string, unknown>;
}

export interface TraceCall extends TraceFields {
  messageType: "CALL";
  action: string;
  error?: never;
}

export interface TraceCallResult extends TraceFields {
  messageType: "CALLRESULT";
  action?: string;
  error?: never;
}

export interface TraceCallError extends TraceFields {
  messageType: "CALLERROR";
  action?: string;
  error: TraceError;
}

/** One Open OCPP Trace v1.1 record. */
export type TraceRecord = TraceCall | TraceCallResult | TraceCallError;
