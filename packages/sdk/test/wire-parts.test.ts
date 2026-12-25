import { describe, expect, it } from "vite-plus/test";
import { boundText, decodeFrame, readFrameParts } from "../src/index.js";
import type { DiagnosticReason, DueResponse, FrameParts, Version } from "../src/index.js";
import { versions } from "./wire-versions.js";

const ignore = { kind: "ignore" } as const;
const longDescription = "d".repeat(256);
const longId = "i".repeat(37);

type Case = readonly [
  label: string,
  raw: string,
  parts: FrameParts,
  /** Undefined where `decodeFrame` accepts the frame. */
  on16: readonly [DiagnosticReason, DueResponse<Version>] | undefined,
  on201: readonly [DiagnosticReason, DueResponse<Version>] | undefined,
];

// The frames of a gateway that a relay forwards and an archive can decompose, though
// a receiver refuses them (#417).
const readable: readonly Case[] = [
  [
    "CALLERROR without details",
    '[4,"id","GenericError","boom"]',
    { messageType: 4, messageId: "id", errorCode: "GenericError", errorDescription: "boom" },
    ["invalid-arity", ignore],
    ["invalid-arity", ignore],
  ],
  [
    "CALLERROR with null details",
    '[4,"id","GenericError","boom",null]',
    {
      messageType: 4,
      messageId: "id",
      errorCode: "GenericError",
      errorDescription: "boom",
      errorDetails: null,
    },
    ["invalid-error", ignore],
    ["invalid-error", ignore],
  ],
  [
    "CALLERROR with a description over 255 characters",
    `[4,"id","GenericError","${longDescription}",{}]`,
    {
      messageType: 4,
      messageId: "id",
      errorCode: "GenericError",
      errorDescription: longDescription,
      errorDetails: {},
    },
    undefined,
    ["invalid-error", ignore],
  ],
  [
    "message id over 36 characters",
    `[2,"${longId}","Heartbeat",{}]`,
    { messageType: 2, messageId: longId, action: "Heartbeat", payload: {} },
    ["invalid-message-id", { kind: "call-error", messageId: longId, code: "FormationViolation" }],
    ["invalid-message-id", { kind: "call-error", messageId: longId, code: "RpcFrameworkError" }],
  ],
  [
    "empty message id",
    '[2,"","Heartbeat",{}]',
    { messageType: 2, messageId: "", action: "Heartbeat", payload: {} },
    ["invalid-message-id", ignore],
    ["invalid-message-id", { kind: "call-error", messageId: "-1", code: "RpcFrameworkError" }],
  ],
  [
    "CALL whose payload is an array",
    '[2,"id","Heartbeat",[1]]',
    { messageType: 2, messageId: "id", action: "Heartbeat", payload: [1] },
    ["invalid-payload", { kind: "call-error", messageId: "id", code: "FormationViolation" }],
    ["invalid-payload", { kind: "call-error", messageId: "id", code: "ProtocolError" }],
  ],
  [
    "CALL with an empty action",
    '[2,"id","",{}]',
    { messageType: 2, messageId: "id", action: "", payload: {} },
    ["invalid-action", { kind: "call-error", messageId: "id", code: "FormationViolation" }],
    ["invalid-action", { kind: "call-error", messageId: "id", code: "RpcFrameworkError" }],
  ],
  [
    "message type written as a string",
    '["3","id",{}]',
    { messageType: 3, messageId: "id", payload: {} },
    ["unknown-message-type", ignore],
    ["unknown-message-type", ignore],
  ],
];

describe("a refused frame that can be read", () => {
  const rows = readable.flatMap(([label, raw, parts, on16, on201]) => [
    [label, "1.6", raw, parts, on16] as const,
    [label, "2.0.1", raw, parts, on201] as const,
  ]);

  it.each(rows)("%s on %s", (_label, version, raw, parts, verdict) => {
    const result = decodeFrame(raw, { version });
    expect(readFrameParts(result.ok ? result.frame : result.value)).toStrictEqual(parts);
    if (result.ok) {
      expect(verdict).toBeUndefined();
      return;
    }
    // The verdict and the due response of a receiver stay those of the codec.
    expect([result.diagnostic.reason, result.diagnostic.response]).toEqual(verdict);
    expect(result.value).toEqual(JSON.parse(raw));
  });

  it.each(versions)("has no value on %s when the text is not JSON", (version) => {
    const result = decodeFrame('[2,"a1","Heart', { version });
    expect(result.ok).toBe(false);
    expect("value" in result).toBe(false);
    expect(readFrameParts(undefined)).toStrictEqual({});
  });
});

describe("readFrameParts", () => {
  it.each<readonly [label: string, frame: unknown, parts: FrameParts]>([
    [
      "a CALL with a null payload",
      [2, "a", "Heartbeat", null],
      { messageType: 2, messageId: "a", action: "Heartbeat", payload: null },
    ],
    [
      "a CALL without a payload",
      [2, "a", "Heartbeat"],
      { messageType: 2, messageId: "a", action: "Heartbeat" },
    ],
    [
      "a signed CALL",
      [2, "a", {}, "Heartbeat-Signed", { payload: "eyJ9" }],
      { messageType: 2, messageId: "a", action: "Heartbeat-Signed", payload: { payload: "eyJ9" } },
    ],
    [
      "a signed CALL without its payload",
      [2, "a", {}, "Heartbeat-Signed"],
      { messageType: 2, messageId: "a", action: "Heartbeat-Signed" },
    ],
    [
      "a CALL with an element too many",
      [2, "a", "Heartbeat", {}, 1],
      { messageType: 2, messageId: "a", action: "Heartbeat", payload: {} },
    ],
    [
      "a CALL whose action is an object",
      [2, "a", {}, {}],
      { messageType: 2, messageId: "a", payload: {} },
    ],
    [
      "a SEND",
      [6, "a", "NotifyPeriodicEventStream", { id: 1 }],
      { messageType: 6, messageId: "a", action: "NotifyPeriodicEventStream", payload: { id: 1 } },
    ],
    [
      "a SEND, which has no signed form",
      [6, "a", {}, "X-Signed", {}],
      { messageType: 6, messageId: "a", payload: "X-Signed" },
    ],
    [
      "a CALLRESULT whose payload is a string",
      [3, "a", "x"],
      { messageType: 3, messageId: "a", payload: "x" },
    ],
    ["a CALLRESULT without a payload", [3, "a"], { messageType: 3, messageId: "a" }],
    [
      "a CALLRESULTERROR",
      [5, "a", "ProtocolError", "", { k: 1 }],
      {
        messageType: 5,
        messageId: "a",
        errorCode: "ProtocolError",
        errorDescription: "",
        errorDetails: { k: 1 },
      },
    ],
    [
      "a CALLERROR whose code and description are not strings",
      [4, "a", 7, null, []],
      { messageType: 4, messageId: "a", errorDetails: [] },
    ],
    ["a message id that is a number, not invented", [3, 12, {}], { messageType: 3, payload: {} }],
    [
      "a message type written as a string",
      ["2", "a", "Heartbeat", {}],
      { messageType: 2, messageId: "a", action: "Heartbeat", payload: {} },
    ],
    ["an unknown type: its id only", [9, "a", "x", {}], { messageType: 9, messageId: "a" }],
    ["a type that is not an integer", [2.5, "a", "x", {}], { messageId: "a" }],
    ["a type that is a text, but no decimal", ["2.0", "a", "x", {}], { messageId: "a" }],
    ["a type that is an empty text", ["", "a"], { messageId: "a" }],
    ["a type whose text is too long to be exact", ["9".repeat(400), "a"], { messageId: "a" }],
    ["an empty array", [], {}],
    ["an object", { messageType: 2 }, {}],
    ["null", null, {}],
    ["a string", "[2]", {}],
  ])("reads %s", (_label, frame, parts) => {
    expect(readFrameParts(frame)).toStrictEqual(parts);
  });

  it("keeps the strings of the peer whole, for the caller to bound", () => {
    const action = "A".repeat(100);
    expect(readFrameParts([2, "a", action, {}]).action).toBe(action);
    expect(boundText(action, 64)).toBe(`${"A".repeat(64)}…`);
    expect(boundText("Heartbeat", 64)).toBe("Heartbeat");
    // A pair across the cut is left out whole.
    expect(boundText("ab😀", 3)).toBe("ab…");
  });
});
