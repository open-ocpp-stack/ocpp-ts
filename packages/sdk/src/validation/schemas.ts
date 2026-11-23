import type { ActionRole, CallAction, SendAction, Version } from "../model/index.js";

/**
 * A JSON Schema document, as vendored from the Open Charge Alliance, or derived
 * by this project for OCPP 1.2 and 1.5 (ADR 0008).
 */
export type JsonSchemaDocument = Readonly<Record<string, unknown>>;

/** The JSON schemas of one OCPP version, keyed by catalog action. */
export interface VersionSchemas<V extends Version> {
  readonly version: V;
  /** Request schema of every CALL action, whoever initiates it. */
  readonly request: Readonly<Record<CallAction<V, ActionRole>, JsonSchemaDocument>>;
  /** Response schema of every CALL action, whoever initiates it. */
  readonly response: Readonly<Record<CallAction<V, ActionRole>, JsonSchemaDocument>>;
  /** Payload schema of every SEND action; empty before OCPP 2.1. */
  readonly send: Readonly<Record<SendAction<V, ActionRole>, JsonSchemaDocument>>;
}

/** Freezes `value` and every object reachable from it, in place. */
export function deepFreeze<T>(value: T): T {
  if (typeof value === "object" && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) {
      deepFreeze(child);
    }
  }
  return value;
}
