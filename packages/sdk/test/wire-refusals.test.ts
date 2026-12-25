import { describe, expect, it } from "vite-plus/test";
import { decodeFrame } from "../src/index.js";
import type { DiagnosticReason, DueResponse, Version } from "../src/index.js";
import { versionRules } from "../src/wire/frames.js";
import { legacy as legacyVersions } from "./wire-versions.js";

type Row<V extends Version> = readonly [
  label: string,
  raw: string,
  reason: DiagnosticReason,
  evidence: { readonly messageType?: number; readonly messageId?: string },
  response: DueResponse<V>,
];

const ignore = { kind: "ignore" } as const;
const tooLongId = "x".repeat(37);

type LegacyVersion = (typeof legacyVersions)[number];

// One row per decision-table row for OCPP-J 1.6, split by message type where the
// due response depends on it. "not specified" marks rows J16 does not cover.
const legacy: readonly Row<LegacyVersion>[] = [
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
    "4 CALLRESULTERROR on 1.x (J16 §4.1.3)",
    '[5,"1","ProtocolError","",{}]',
    "unsupported-message-type",
    { messageType: 5, messageId: "1" },
    ignore,
  ],
  [
    "4 SEND on 1.x (J16 §4.1.3)",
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
    "5 CALL id over 36 characters (J16 §4.2.3, code not specified)",
    `[2,"${tooLongId}","Heartbeat",{}]`,
    "invalid-message-id",
    { messageType: 2, messageId: tooLongId },
    { kind: "call-error", messageId: tooLongId, code: "FormationViolation" },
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
    "6 CALL with 5 elements, no signed frames in 1.x (J16 §4.2.1)",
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

const legacyRows = legacyVersions.flatMap((version) =>
  legacy.map((row) => [version, ...row] as const),
);

describe("decodeFrame refusals on OCPP 1.2, 1.5 and 1.6", () => {
  it.each(legacyRows)("%s %s", (version, _label, raw, reason, evidence, response) => {
    const result = decodeFrame(raw, { version });
    expect(result.raw).toBe(raw);
    if (result.ok) throw new Error("expected a refusal");
    const { message, ...diagnostic } = result.diagnostic;
    expect(diagnostic).toStrictEqual({ reason, ...evidence, response });
    expect(message).toEqual(expect.any(String));
    expect(message).not.toBe("");
  });
});

type ModernVersion = "2.0.1" | "2.1";

const unreadableAnswer = {
  kind: "call-error",
  messageId: "-1",
  code: "RpcFrameworkError",
} as const;
const rpcFrameworkError = (messageId: string) =>
  ({ kind: "call-error", messageId, code: "RpcFrameworkError" }) as const;
const protocolError = (messageId: string) =>
  ({ kind: "call-error", messageId, code: "ProtocolError" }) as const;
const longDescription = "x".repeat(256);

// Rows shared by OCPP 2.0.1 and 2.1 (P4-201 and P4-21 share §4.1-§4.3).
// "not specified" marks rows Part 4 does not cover; the code then follows the
// §4.3 table description.
const modern: readonly Row<ModernVersion>[] = [
  [
    '1 invalid JSON (P4 §4.2.3 "-1", code by §4.3)',
    '[2,"1","Heartbeat",{}',
    "invalid-json",
    {},
    unreadableAnswer,
  ],
  ["2 not an array (not specified)", '{"type":2}', "not-an-array", {}, unreadableAnswer],
  ["2 JSON string (not specified)", '"[2]"', "not-an-array", {}, unreadableAnswer],
  ["3 empty array (E201/E21 §4.1)", "[]", "unknown-message-type", {}, ignore],
  [
    "3 string type (E201/E21 §4.1, not specified)",
    '["2","1","Heartbeat",{}]',
    "unknown-message-type",
    { messageId: "1" },
    ignore,
  ],
  [
    "3 non-integer type (E201/E21 §4.1)",
    '[2.5,"1","Heartbeat",{}]',
    "unknown-message-type",
    { messageType: 2.5, messageId: "1" },
    ignore,
  ],
  [
    "3 type 7 (E201/E21 §4.1)",
    '[7,"1",{}]',
    "unknown-message-type",
    { messageType: 7, messageId: "1" },
    ignore,
  ],
  [
    "5 CALL id not a string (P4 §4.2.3, §4.3)",
    '[2,1,"Heartbeat",{}]',
    "invalid-message-id",
    { messageType: 2 },
    unreadableAnswer,
  ],
  [
    "5 CALL id missing (P4 §4.2.3)",
    "[2]",
    "invalid-message-id",
    { messageType: 2 },
    unreadableAnswer,
  ],
  [
    "5 CALL empty id (not specified)",
    '[2,"","Heartbeat",{}]',
    "invalid-message-id",
    { messageType: 2, messageId: "" },
    unreadableAnswer,
  ],
  [
    "5 CALL id over 36 characters (P4 §4.2.3)",
    `[2,"${tooLongId}","Heartbeat",{}]`,
    "invalid-message-id",
    { messageType: 2, messageId: tooLongId },
    { kind: "call-error", messageId: tooLongId, code: "RpcFrameworkError" },
  ],
  [
    "5 CALLERROR id not a string (never answered, not specified)",
    '[4,{},"GenericError","",{}]',
    "invalid-message-id",
    { messageType: 4 },
    ignore,
  ],
  [
    "6 CALL with 3 elements (P4 §4.2.1, code by §4.3)",
    '[2,"1","Heartbeat"]',
    "invalid-arity",
    { messageType: 2, messageId: "1" },
    rpcFrameworkError("1"),
  ],
  [
    "6 CALL with 6 elements (P4 §4.2.1, §7.1)",
    '[2,"1",{},"Heartbeat-Signed",{},{}]',
    "invalid-arity",
    { messageType: 2, messageId: "1" },
    rpcFrameworkError("1"),
  ],
  [
    "6 CALLERROR with 4 elements (P4 §4.2.3)",
    '[4,"1","GenericError",""]',
    "invalid-arity",
    { messageType: 4, messageId: "1" },
    ignore,
  ],
  [
    "7 CALL action not a string (P4 §4.2.1, code by §4.3)",
    '[2,"1",42,{}]',
    "invalid-action",
    { messageType: 2, messageId: "1" },
    rpcFrameworkError("1"),
  ],
  [
    "7 CALL empty action (P4 §4.1.6, code by §4.3)",
    '[2,"1","",{}]',
    "invalid-action",
    { messageType: 2, messageId: "1" },
    rpcFrameworkError("1"),
  ],
  [
    "8 CALL payload is an array (P4 §4.1.5, §4.3 ProtocolError)",
    '[2,"1","Heartbeat",[]]',
    "invalid-payload",
    { messageType: 2, messageId: "1" },
    protocolError("1"),
  ],
  [
    "8 CALL payload is a string (P4 §4.1.5, §4.3 ProtocolError)",
    '[2,"1","Heartbeat","{}"]',
    "invalid-payload",
    { messageType: 2, messageId: "1" },
    protocolError("1"),
  ],
  [
    "9 CALLERROR code not a string (P4 Table 7)",
    '[4,"1",1,"",{}]',
    "invalid-error",
    { messageType: 4, messageId: "1" },
    ignore,
  ],
  [
    "9 CALLERROR description not a string (P4 Table 7)",
    '[4,"1","GenericError",null,{}]',
    "invalid-error",
    { messageType: 4, messageId: "1" },
    ignore,
  ],
  [
    "9 CALLERROR description over 255 characters (P4 Table 7 string[255])",
    `[4,"1","GenericError","${longDescription}",{}]`,
    "invalid-error",
    { messageType: 4, messageId: "1" },
    ignore,
  ],
  [
    '9 CALLERROR details null (P4 Table 7 "MUST fill in an empty object")',
    '[4,"1","GenericError","",null]',
    "invalid-error",
    { messageType: 4, messageId: "1" },
    ignore,
  ],
  [
    "9 CALLERROR details an array (P4 Table 7)",
    '[4,"1","GenericError","",[]]',
    "invalid-error",
    { messageType: 4, messageId: "1" },
    ignore,
  ],
  // Signed CALL [2, id, {extension}, "<Action>-Signed", {signedPayload}] (P4 §7.1):
  // a 5-element type 2 is read as signed, so its element 3 is the action.
  [
    "7 signed CALL action without the -Signed suffix (P4 §7.1)",
    '[2,"1",{},"BootNotification",{}]',
    "invalid-action",
    { messageType: 2, messageId: "1" },
    rpcFrameworkError("1"),
  ],
  [
    "7 signed CALL action with a lower-case suffix (P4 §7.1, case-sensitive §4.1.6)",
    '[2,"1",{},"BootNotification-signed",{}]',
    "invalid-action",
    { messageType: 2, messageId: "1" },
    rpcFrameworkError("1"),
  ],
  [
    "7 signed CALL action with an empty prefix (P4 §7.1)",
    '[2,"1",{},"-Signed",{}]',
    "invalid-action",
    { messageType: 2, messageId: "1" },
    rpcFrameworkError("1"),
  ],
  [
    "7 signed CALL action not a string (P4 §7.1)",
    '[2,"1",{},42,{}]',
    "invalid-action",
    { messageType: 2, messageId: "1" },
    rpcFrameworkError("1"),
  ],
  [
    "7 five-element CALL with an unsigned layout (P4 §7.1)",
    '[2,"1","Heartbeat",{},{}]',
    "invalid-action",
    { messageType: 2, messageId: "1" },
    rpcFrameworkError("1"),
  ],
  [
    "8 signed CALL extension null (P4 §7.1)",
    '[2,"1",null,"Heartbeat-Signed",{}]',
    "invalid-payload",
    { messageType: 2, messageId: "1" },
    protocolError("1"),
  ],
  [
    "8 signed CALL extension an array (P4 §7.1)",
    '[2,"1",[],"Heartbeat-Signed",{}]',
    "invalid-payload",
    { messageType: 2, messageId: "1" },
    protocolError("1"),
  ],
  [
    "8 signed CALL signed payload null (P4 §7.1)",
    '[2,"1",{},"Heartbeat-Signed",null]',
    "invalid-payload",
    { messageType: 2, messageId: "1" },
    protocolError("1"),
  ],
  [
    "8 signed CALL signed payload a string (P4 §7.1)",
    '[2,"1",{},"Heartbeat-Signed","eyJhbGciOiJFUzI1NiJ9"]',
    "invalid-payload",
    { messageType: 2, messageId: "1" },
    protocolError("1"),
  ],
];

// OCPP 2.0.1 only: no CALLRESULTERROR, no SEND, malformed CALLRESULT ignored.
const v201: readonly Row<"2.0.1">[] = [
  [
    "4 CALLRESULTERROR on 2.0.1 (P4-201 Table 3, E201 §4.1)",
    '[5,"1","ProtocolError","",{}]',
    "unsupported-message-type",
    { messageType: 5, messageId: "1" },
    ignore,
  ],
  [
    "4 SEND on 2.0.1 (P4-201 Table 3, E201 §4.1)",
    '[6,"1","NotifyEvent",{}]',
    "unsupported-message-type",
    { messageType: 6, messageId: "1" },
    ignore,
  ],
  [
    "4 SEND with an unreadable id on 2.0.1 (row 4 before row 5)",
    '[6,null,"NotifyEvent",{}]',
    "unsupported-message-type",
    { messageType: 6 },
    ignore,
  ],
  [
    "5 CALLRESULT id not a string, dropped (P4-201 §4.2.3 allowed to drop)",
    "[3,null,{}]",
    "invalid-message-id",
    { messageType: 3 },
    ignore,
  ],
  [
    "5 CALLRESULT empty id, dropped (not specified)",
    '[3,"",{}]',
    "invalid-message-id",
    { messageType: 3, messageId: "" },
    ignore,
  ],
  [
    "5 CALLRESULT id over 36 characters, dropped (P4-201 §4.1.4)",
    `[3,"${tooLongId}",{}]`,
    "invalid-message-id",
    { messageType: 3, messageId: tooLongId },
    ignore,
  ],
  [
    "6 CALLRESULT with 4 elements, no FR.06 on 2.0.1 (P4-201 §4.2.2)",
    '[3,"1",{},{}]',
    "invalid-arity",
    { messageType: 3, messageId: "1" },
    ignore,
  ],
  [
    "8 CALLRESULT payload is a number, no FR.06 on 2.0.1 (P4-201 §4.1.5)",
    '[3,"1",1]',
    "invalid-payload",
    { messageType: 3, messageId: "1" },
    ignore,
  ],
];

const resultError = (messageId: string, code: "RpcFrameworkError" | "ProtocolError") =>
  ({ kind: "call-result-error", messageId, code }) as const;

// OCPP 2.1 only: CALLRESULTERROR (P2-21 FR.06), SEND never answered (P4-21 §4.2.4).
const v21: readonly Row<"2.1">[] = [
  // FR.06 owes a CALLRESULTERROR, which no id can match (P4-21 §4.1.4): "-1"
  // is this SDK's reading, §4.2.3 defines it for a CALLERROR only.
  [
    "5 CALLRESULT id not a string (P2-21 FR.06, P4-21 §4.2.3)",
    "[3,null,{}]",
    "invalid-message-id",
    { messageType: 3 },
    resultError("-1", "RpcFrameworkError"),
  ],
  [
    "5 CALLRESULT empty id (P2-21 FR.06, not specified)",
    '[3,"",{}]',
    "invalid-message-id",
    { messageType: 3, messageId: "" },
    resultError("-1", "RpcFrameworkError"),
  ],
  [
    "5 CALLRESULT id over 36 characters (P2-21 FR.06, P4-21 §4.1.4)",
    `[3,"${tooLongId}",{}]`,
    "invalid-message-id",
    { messageType: 3, messageId: tooLongId },
    resultError(tooLongId, "RpcFrameworkError"),
  ],
  [
    "5 CALLRESULTERROR id not a string (never answered)",
    '[5,null,"ProtocolError","",{}]',
    "invalid-message-id",
    { messageType: 5 },
    ignore,
  ],
  [
    "5 SEND id not a string (P4-21 §4.2.4 never answered)",
    '[6,1,"NotifyPeriodicEventStream",{}]',
    "invalid-message-id",
    { messageType: 6 },
    ignore,
  ],
  [
    "6 CALLRESULT with 4 elements (P2-21 FR.06, code by §4.3)",
    '[3,"1",{},{}]',
    "invalid-arity",
    { messageType: 3, messageId: "1" },
    resultError("1", "RpcFrameworkError"),
  ],
  [
    "6 CALLRESULT with 2 elements (P2-21 FR.06, code by §4.3)",
    '[3,"1"]',
    "invalid-arity",
    { messageType: 3, messageId: "1" },
    resultError("1", "RpcFrameworkError"),
  ],
  [
    "6 CALLRESULTERROR with 4 elements (P4-21 §4.2.3, never answered)",
    '[5,"1","ProtocolError",""]',
    "invalid-arity",
    { messageType: 5, messageId: "1" },
    ignore,
  ],
  [
    "6 SEND with 3 elements (P4-21 §4.2.4 never answered)",
    '[6,"1","NotifyPeriodicEventStream"]',
    "invalid-arity",
    { messageType: 6, messageId: "1" },
    ignore,
  ],
  [
    "7 SEND action not a string (P4-21 §4.2.4 never answered)",
    '[6,"1",42,{}]',
    "invalid-action",
    { messageType: 6, messageId: "1" },
    ignore,
  ],
  [
    "7 SEND empty action (P4-21 §4.2.4 never answered)",
    '[6,"1","",{}]',
    "invalid-action",
    { messageType: 6, messageId: "1" },
    ignore,
  ],
  [
    "8 CALLRESULT payload is a number (P2-21 FR.06, §4.3 ProtocolError)",
    '[3,"1",1]',
    "invalid-payload",
    { messageType: 3, messageId: "1" },
    resultError("1", "ProtocolError"),
  ],
  [
    "8 CALLRESULT payload is an array (P2-21 FR.06, §4.3 ProtocolError)",
    '[3,"1",[]]',
    "invalid-payload",
    { messageType: 3, messageId: "1" },
    resultError("1", "ProtocolError"),
  ],
  [
    "8 SEND payload is an array (P4-21 §4.2.4 never answered)",
    '[6,"1","NotifyPeriodicEventStream",[]]',
    "invalid-payload",
    { messageType: 6, messageId: "1" },
    ignore,
  ],
  [
    "9 CALLRESULTERROR code not a string (P4-21 Table 7, never answered)",
    '[5,"1",1,"",{}]',
    "invalid-error",
    { messageType: 5, messageId: "1" },
    ignore,
  ],
  [
    "9 CALLRESULTERROR description over 255 characters (P4-21 Table 7)",
    `[5,"1","ProtocolError","${longDescription}",{}]`,
    "invalid-error",
    { messageType: 5, messageId: "1" },
    ignore,
  ],
  [
    "9 CALLRESULTERROR details null (P4-21 Table 7)",
    '[5,"1","ProtocolError","",null]',
    "invalid-error",
    { messageType: 5, messageId: "1" },
    ignore,
  ],
];

const modernRows = [
  ...modern.map((row) => ["2.0.1", ...row] as const),
  ...v201.map((row) => ["2.0.1", ...row] as const),
  ...modern.map((row) => ["2.1", ...row] as const),
  ...v21.map((row) => ["2.1", ...row] as const),
];

describe("decodeFrame refusals on OCPP 2.0.1 and 2.1", () => {
  it.each(modernRows)("%s %s", (version, _label, raw, reason, evidence, response) => {
    const result = decodeFrame(raw, { version });
    expect(result.raw).toBe(raw);
    if (result.ok) throw new Error("expected a refusal");
    const { message, ...diagnostic } = result.diagnostic;
    expect(diagnostic).toStrictEqual({ reason, ...evidence, response });
    expect(message).toEqual(expect.any(String));
    expect(message).not.toBe("");
  });
});

// P2-21 FR.06: only an edition with a CALLRESULTERROR answers a CALLRESULT.
describe.each(Object.keys(versionRules) as Version[])("the OCPP %s decoder rules", (version) => {
  it("answer an unreadable CALLRESULT id only where a CALLRESULTERROR exists", () => {
    const { unreadable, callResultError } = versionRules[version];
    expect(callResultError || !unreadable?.messageTypes.includes(3)).toBe(true);
  });
});

// Frames one version refuses and another accepts: the code table is enforced on
// encode only (facts "spelling trap"), the 255 limit exists on 2.x only.
const legacyEdges = [
  [
    "CALLERROR description over 255 characters (no limit in J16 Table 6)",
    `[4,"1","GenericError","${longDescription}",{}]`,
  ],
  ["CALLERROR with the 2.x spelling FormatViolation", '[4,"1","FormatViolation","",{}]'],
] as const;

const acceptedEdges = [
  ...legacyVersions.flatMap((version) => legacyEdges.map((row) => [version, ...row] as const)),
  [
    "2.0.1",
    "CALLERROR description of exactly 255 characters (P4 Table 7)",
    `[4,"1","GenericError","${"x".repeat(255)}",{}]`,
  ],
  [
    "2.1",
    "CALLRESULTERROR description of exactly 255 characters (P4-21 Table 7)",
    `[5,"1","ProtocolError","${"x".repeat(255)}",{}]`,
  ],
  [
    "2.0.1",
    "CALLERROR with the 1.6 spelling OccurenceConstraintViolation (P2-201 B06.FR.16)",
    '[4,"1","OccurenceConstraintViolation","",{}]',
  ],
  [
    "2.1",
    "CALLERROR with the 1.6 spelling OccurenceConstraintViolation (P2-21 B06.FR.16)",
    '[4,"1","OccurenceConstraintViolation","",{}]',
  ],
  [
    "2.1",
    "CALLRESULTERROR with the 1.6 spelling OccurenceConstraintViolation",
    '[5,"1","OccurenceConstraintViolation","",{}]',
  ],
  ["2.0.1", "CALLERROR with a code outside the table", '[4,"1","VendorSpecificError","",{}]'],
] as const;

describe("decodeFrame accepts error frames other versions would refuse", () => {
  it.each(acceptedEdges)("%s %s", (version, _label, raw) => {
    const result = decodeFrame(raw, { version });
    expect(result).toStrictEqual({ ok: true, raw, frame: JSON.parse(raw) });
    expect(result.raw).toBe(raw);
  });
});
