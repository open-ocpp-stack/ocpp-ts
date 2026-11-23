import type { ActionRole, CallAction, SendAction, Version } from "../model/index.js";

/**
 * A JSON Schema document, as vendored from the Open Charge Alliance, or derived
 * by this project for OCPP 1.2 and 1.5 (ADR 0008).
 */
export type JsonSchemaDocument = Readonly<Record<string, unknown>>;

/**
 * A point where the specification and the WSDL of OCPP 1.2 or 1.5 disagree, as a
 * rule stricter than the schema derived by this project (ADR 0008).
 */
export interface SpecificationDivergence {
  /** Stable name of the rule, unique among all versions. */
  readonly id: string;
  /** CALL action the rule applies to. */
  readonly action: string;
  /** Payload of that action the rule applies to. */
  readonly kind: "request" | "response";
  /** Section of the specification the rule comes from or disagrees with. */
  readonly source: {
    /** Path of the specification inside its Open Charge Alliance archive. */
    readonly document: string;
    /** Number of the section, such as `"6.2"`. */
    readonly section: string;
  };
  /** Schema of the rule alone; it adds to the derived schema, without a `$schema`. */
  readonly schema: JsonSchemaDocument;
}

/** The JSON schemas of one OCPP version, keyed by catalog action. */
export interface VersionSchemas<V extends Version> {
  readonly version: V;
  /** Request schema of every CALL action, whoever initiates it. */
  readonly request: Readonly<Record<CallAction<V, ActionRole>, JsonSchemaDocument>>;
  /** Response schema of every CALL action, whoever initiates it. */
  readonly response: Readonly<Record<CallAction<V, ActionRole>, JsonSchemaDocument>>;
  /** Payload schema of every SEND action; empty before OCPP 2.1. */
  readonly send: Readonly<Record<SendAction<V, ActionRole>, JsonSchemaDocument>>;
  /** Points where the specification and the WSDL disagree; only OCPP 1.2 and 1.5 have any. */
  readonly divergences?: readonly SpecificationDivergence[];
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
