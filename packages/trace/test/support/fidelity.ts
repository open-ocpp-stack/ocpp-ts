import { Ajv2020 } from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import { expect } from "vite-plus/test";
import type { TraceRecord, TraceResult } from "../../src/index.js";
import { readCorpus } from "./corpus.js";

// The schema puts `required` and `properties` apart, which the strict mode refuses.
const ajv = new Ajv2020({ allErrors: true, strict: false });
addFormats.default(ajv);
const validate = ajv.compile<TraceRecord>(JSON.parse(readCorpus("schema/trace-v1.schema.json")));

/** The record of a line, valid against the pinned schema. */
export function readRecord(line: string): TraceRecord {
  const record: unknown = JSON.parse(line);
  if (!validate(record)) throw new Error(ajv.errorsText(validate.errors));
  return record;
}

/** The record of a result, after the checks that every producer owes to the format. */
export function recordOf(result: TraceResult): TraceRecord {
  if (!result.ok) throw new Error(`not traced: ${result.reason}`);
  const record = readRecord(JSON.stringify(result.record));
  // Nothing is lost or changed by JSON: no `undefined`, no exotic value.
  expect(record).toStrictEqual(result.record);
  expectRawFidelity(record);
  return record;
}

/**
 * The producer rule on `raw` of the specification's `conformance/README.md`,
 * for an OCPP-J record: the text decodes to exactly what the record holds.
 */
function expectRawFidelity(record: TraceRecord): void {
  if (record.raw === undefined || record.transport !== "json") return;
  const frame: unknown = JSON.parse(record.raw);
  const { messageType, messageId, action, payload } = record;
  if (messageType === "CALL") expect(frame).toEqual([2, messageId, action, payload]);
  else if (messageType === "CALLRESULT") expect(frame).toEqual([3, messageId, payload]);
  else {
    const { code, description, details } = record.error;
    const rest = "details" in record.error ? [details] : [];
    expect(frame).toEqual([4, messageId, code, description, ...rest]);
  }
}
