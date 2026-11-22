import { describe, expect, it } from "vite-plus/test";
import { decodeFrame } from "../src/index.js";
import type { DiagnosticReason, DueResponse } from "../src/index.js";

type Row<V extends "1.6" | "2.0.1" | "2.1"> = readonly [
  label: string,
  raw: string,
  reason: DiagnosticReason,
  evidence: { readonly messageType?: number; readonly messageId?: string },
  response: DueResponse<V>,
];

const ignore = { kind: "ignore" } as const;
const tooLongId = "x".repeat(37);

// One row per decision-table row for OCPP 1.6, split by message type where the
// due response depends on it. "not specified" marks rows J16 does not cover.
const legacy: readonly Row<"1.6">[] = [
  [
    "1 invalid JSON (J16 §4.1.2, not specified)",
    '[2,"1","Heartbeat",{}',
    "invalid-json",
    {},
    ignore,
  ],
  ["2 not an array (not specified)", '{"type":2}', "not-an-array", {}, ignore],
  ["2 JSON string (not specified)", '"[2]"', "not-an-array", {}, ignore],
  ["3 empty array (J16 §4.1.3)", "[]", "unknown-message-type", {}, ignore],
  [
    "3 string type (J16 §4.1.3, not specified)",
    '["2","1","Heartbeat",{}]',
    "unknown-message-type",
    { messageId: "1" },
    ignore,
  ],
  [
    "3 non-integer type (J16 §4.1.3)",
    '[2.5,"1","Heartbeat",{}]',
    "unknown-message-type",
    { messageType: 2.5, messageId: "1" },
    ignore,
  ],
  [
    "3 type 7 (J16 §4.1.3)",
    '[7,"1",{}]',
    "unknown-message-type",
    { messageType: 7, messageId: "1" },
    ignore,
  ],
  [
    "3 type 1 (J16 §4.1.3)",
    '[1,"1",{}]',
    "unknown-message-type",
    { messageType: 1, messageId: "1" },
    ignore,
  ],
  [
    "4 CALLRESULTERROR on 1.6 (J16 §4.1.3)",
    '[5,"1","ProtocolError","",{}]',
    "unsupported-message-type",
    { messageType: 5, messageId: "1" },
    ignore,
  ],
  [
    "4 SEND on 1.6 (J16 §4.1.3)",
    '[6,"1","NotifyEvent",{}]',
    "unsupported-message-type",
    { messageType: 6, messageId: "1" },
    ignore,
  ],
  [
    "5 CALL id not a string (not specified)",
    '[2,1,"Heartbeat",{}]',
    "invalid-message-id",
    { messageType: 2 },
    ignore,
  ],
  ["5 CALL id missing (not specified)", "[2]", "invalid-message-id", { messageType: 2 }, ignore],
  [
    "5 CALL empty id (not specified)",
    '[2,"","Heartbeat",{}]',
    "invalid-message-id",
    { messageType: 2, messageId: "" },
    ignore,
  ],
  [
    "5 CALL id over 36 characters (J16 §4.1.4)",
    `[2,"${tooLongId}","Heartbeat",{}]`,
    "invalid-message-id",
    { messageType: 2, messageId: tooLongId },
    ignore,
  ],
  [
    "5 CALLRESULT id not a string (not specified)",
    "[3,null,{}]",
    "invalid-message-id",
    { messageType: 3 },
    ignore,
  ],
  [
    "5 CALLERROR id not a string (not specified)",
    '[4,{},"GenericError","",{}]',
    "invalid-message-id",
    { messageType: 4 },
    ignore,
  ],
  [
    "6 CALL with 3 elements (J16 §4.2.1, not specified)",
    '[2,"1","Heartbeat"]',
    "invalid-arity",
    { messageType: 2, messageId: "1" },
    { kind: "call-error", messageId: "1", code: "FormationViolation" },
  ],
  [
    "6 CALL with 5 elements, no signed frames in 1.6 (J16 §4.2.1)",
    '[2,"1",{},"Heartbeat-Signed",{}]',
    "invalid-arity",
    { messageType: 2, messageId: "1" },
    { kind: "call-error", messageId: "1", code: "FormationViolation" },
  ],
  [
    "6 CALLRESULT with 4 elements (J16 §4.2.2)",
    '[3,"1",{},{}]',
    "invalid-arity",
    { messageType: 3, messageId: "1" },
    ignore,
  ],
  [
    "6 CALLERROR with 4 elements (J16 §4.2.3)",
    '[4,"1","GenericError",""]',
    "invalid-arity",
    { messageType: 4, messageId: "1" },
    ignore,
  ],
  [
    "7 CALL action not a string (J16 Table 4, not specified)",
    '[2,"1",42,{}]',
    "invalid-action",
    { messageType: 2, messageId: "1" },
    { kind: "call-error", messageId: "1", code: "FormationViolation" },
  ],
  [
    "7 CALL empty action (J16 Table 4, not specified)",
    '[2,"1","",{}]',
    "invalid-action",
    { messageType: 2, messageId: "1" },
    { kind: "call-error", messageId: "1", code: "FormationViolation" },
  ],
  [
    "8 CALL payload is an array (J16 Table 7)",
    '[2,"1","Heartbeat",[]]',
    "invalid-payload",
    { messageType: 2, messageId: "1" },
    { kind: "call-error", messageId: "1", code: "FormationViolation" },
  ],
  [
    "8 CALL payload is a string (J16 Table 7)",
    '[2,"1","Heartbeat","{}"]',
    "invalid-payload",
    { messageType: 2, messageId: "1" },
    { kind: "call-error", messageId: "1", code: "FormationViolation" },
  ],
  [
    "8 CALLRESULT payload is a number (J16 §4.2.2)",
    '[3,"1",1]',
    "invalid-payload",
    { messageType: 3, messageId: "1" },
    ignore,
  ],
  [
    "9 CALLERROR code not a string (J16 Table 6)",
    '[4,"1",1,"",{}]',
    "invalid-error",
    { messageType: 4, messageId: "1" },
    ignore,
  ],
  [
    "9 CALLERROR description not a string (J16 Table 6)",
    '[4,"1","GenericError",null,{}]',
    "invalid-error",
    { messageType: 4, messageId: "1" },
    ignore,
  ],
  [
    "9 CALLERROR details null (J16 Table 6)",
    '[4,"1","GenericError","",null]',
    "invalid-error",
    { messageType: 4, messageId: "1" },
    ignore,
  ],
  [
    "9 CALLERROR details an array (J16 Table 6)",
    '[4,"1","GenericError","",[]]',
    "invalid-error",
    { messageType: 4, messageId: "1" },
    ignore,
  ],
];

describe("decodeFrame refusals on OCPP 1.6", () => {
  it.each(legacy)("%s", (_label, raw, reason, evidence, response) => {
    const result = decodeFrame(raw, { version: "1.6" });
    expect(result.raw).toBe(raw);
    if (result.ok) throw new Error("expected a refusal");
    const { message, ...diagnostic } = result.diagnostic;
    expect(diagnostic).toStrictEqual({ reason, ...evidence, response });
    expect(message).toEqual(expect.any(String));
    expect(message).not.toBe("");
  });
});
