import { describe, expect, it } from "vite-plus/test";
import type { TransportListener, Version } from "../src/index.js";
import { createJsonChannel } from "../src/rpc/json-channel.js";
import type { InboundMessage, OutboundMessage } from "../src/rpc/messages.js";

const editions = ["1.6", "2.0.1", "2.1"] as const;
const modern = ["2.0.1", "2.1"] as const;

/** A channel, and what it wrote, received and was told. */
function open(version: Version) {
  const written: string[] = [];
  const received: InboundMessage[] = [];
  const closed: unknown[] = [];
  let listener!: TransportListener;
  const channel = createJsonChannel(
    {
      write: async (raw) => {
        written.push(raw);
      },
      subscribe: (subscribed) => {
        listener = subscribed;
      },
      close: () => {},
    },
    version,
  );
  channel.subscribe({
    message: (message) => received.push(message),
    closed: (cause) => closed.push(cause),
    lost: () => {},
  });
  return { channel, listener, written, received, closed };
}

const reread: () => unknown = expect.any(Function);

/** What a channel makes of one text. */
function receive(version: Version, frame: unknown): readonly InboundMessage[] {
  const { listener, received } = open(version);
  listener.message(typeof frame === "string" ? frame : JSON.stringify(frame));
  return received;
}

describe("JSON channel, incoming", () => {
  describe.each(editions)("on %s", (version) => {
    it.each<[string, readonly unknown[], InboundMessage]>([
      [
        "CALL",
        [2, "a-1", "Reset", { type: "Soft" }],
        { kind: "call", messageId: "a-1", action: "Reset", payload: { type: "Soft" }, reread },
      ],
      [
        "CALL without a payload",
        [2, "a-1", "Reset", null],
        { kind: "call", messageId: "a-1", action: "Reset", payload: null, reread },
      ],
      [
        "CALLRESULT",
        [3, "a-1", { status: "Accepted" }],
        { kind: "result", messageId: "a-1", payload: { status: "Accepted" } },
      ],
      [
        "CALLRESULT without a payload",
        [3, "a-1", null],
        { kind: "result", messageId: "a-1", payload: null },
      ],
      [
        "CALLERROR, whatever its code",
        [4, "a-1", "Unheard", "why", { at: 1 }],
        {
          kind: "error",
          messageId: "a-1",
          code: "Unheard",
          description: "why",
          details: { at: 1 },
        },
      ],
    ])("gives a %s", (_, frame, message) => {
      expect(receive(version, frame)).toEqual([message]);
    });
  });

  it("reads the payload of a CALL again as it arrived", () => {
    const [message] = receive("2.1", [2, "a-1", "Reset", { type: "Immediate" }]);
    if (message?.kind !== "call") throw new Error("Expected a CALL");
    Object.assign(message.payload as object, { type: "changed" });
    expect(message.reread?.()).toEqual({ type: "Immediate" });
  });

  it("gives a CALLRESULTERROR on 2.1", () => {
    expect(receive("2.1", [5, "a-1", "InternalError", "why", { at: 1 }])).toEqual([
      {
        kind: "result-error",
        messageId: "a-1",
        code: "InternalError",
        description: "why",
        details: { at: 1 },
      },
    ]);
  });

  it.each([{ id: 0 }, null])("gives a SEND on 2.1, payload %j", (payload) => {
    expect(receive("2.1", [6, "a-1", "NotifyPeriodicEventStream", payload])).toEqual([
      { kind: "send", messageId: "a-1", action: "NotifyPeriodicEventStream", payload },
    ]);
  });

  it("tells that the connection ended, and why", () => {
    const { listener, closed } = open("2.1");
    listener.closed("cause");
    expect(closed).toEqual(["cause"]);
  });
});

const longId = "x".repeat(37);

// What is due: P4-201 and P4-21 §4.2.3 for "-1"; FR.06 of P2-21 for a CALLRESULT,
// with "-1" when its id cannot be read.
describe("JSON channel, refused frames", () => {
  describe.each(editions)("on %s", (version) => {
    const unreadable =
      version === "1.6"
        ? {}
        : { due: { kind: "error", messageId: "-1", code: "RpcFrameworkError" } };
    // Dropped on 2.0.1 (P4-201 §4.2.3, "allowed to drop"), a CALLRESULTERROR on 2.1 (FR.06).
    const unreadableResult =
      version === "2.1"
        ? { due: { kind: "result-error", messageId: "-1", code: "RpcFrameworkError" } }
        : {};
    const wrapperCode = version === "1.6" ? "FormationViolation" : "RpcFrameworkError";
    const payloadCode = version === "1.6" ? "FormationViolation" : "ProtocolError";
    const error = (code: string) => ({ due: { kind: "error", messageId: "a-1", code } });
    const resultError = (code: string) =>
      version === "2.1" ? { due: { kind: "result-error", messageId: "a-1", code } } : {};

    it.each<[string, unknown, object]>([
      ["a text that is not JSON", "[2,", { reason: "invalid-json", ...unreadable }],
      ["a text that is not an array", "{}", { reason: "not-an-array", ...unreadable }],
      [
        "an unreadable message type",
        ["2", "a-1"],
        { reason: "unknown-message-type", messageId: "a-1" },
      ],
      [
        "an unknown message type",
        [7, "a-1", "Reset", {}],
        { reason: "unknown-message-type", messageId: "a-1" },
      ],
      [
        "a CALL without a readable id",
        [2, 1, "Reset", {}],
        { reason: "invalid-message-id", refused: "call", ...unreadable },
      ],
      [
        "a CALL with a long id",
        [2, longId, "Reset", {}],
        {
          reason: "invalid-message-id",
          refused: "call",
          messageId: longId,
          due: { kind: "error", messageId: longId, code: wrapperCode },
        },
      ],
      [
        "a CALLRESULT without a readable id",
        [3, 1, {}],
        { reason: "invalid-message-id", refused: "result", ...unreadableResult },
      ],
      [
        "a CALLRESULT with a long id",
        [3, longId, {}],
        {
          reason: "invalid-message-id",
          refused: "result",
          messageId: longId,
          ...(version === "2.1" && {
            due: { kind: "result-error", messageId: longId, code: wrapperCode },
          }),
        },
      ],
      [
        "a CALLERROR with an empty id",
        [4, "", "InternalError", "", {}],
        { reason: "invalid-message-id", refused: "error", messageId: "" },
      ],
      [
        "a short CALL",
        [2, "a-1", "Reset"],
        { reason: "invalid-arity", refused: "call", messageId: "a-1", ...error(wrapperCode) },
      ],
      [
        "a long CALL",
        [2, "a-1", "Reset", {}, {}, {}],
        { reason: "invalid-arity", refused: "call", messageId: "a-1", ...error(wrapperCode) },
      ],
      [
        "a long CALLRESULT",
        [3, "a-1", {}, {}],
        {
          reason: "invalid-arity",
          refused: "result",
          messageId: "a-1",
          ...resultError(wrapperCode),
        },
      ],
      [
        "a short CALLERROR",
        [4, "a-1", "InternalError"],
        { reason: "invalid-arity", refused: "error", messageId: "a-1" },
      ],
      [
        "a CALL without an action",
        [2, "a-1", "", {}],
        { reason: "invalid-action", refused: "call", messageId: "a-1", ...error(wrapperCode) },
      ],
      [
        "a CALL whose payload is an array",
        [2, "a-1", "Reset", []],
        {
          reason: "invalid-payload",
          refused: "call",
          messageId: "a-1",
          action: "Reset",
          ...error(payloadCode),
        },
      ],
      [
        "a CALL whose payload is a scalar",
        [2, "a-1", "Reset", 1],
        {
          reason: "invalid-payload",
          refused: "call",
          messageId: "a-1",
          action: "Reset",
          ...error(payloadCode),
        },
      ],
      [
        "a CALLRESULT whose payload is an array",
        [3, "a-1", []],
        {
          reason: "invalid-payload",
          refused: "result",
          messageId: "a-1",
          ...resultError(payloadCode),
        },
      ],
      [
        "a CALLERROR whose code is not a string",
        [4, "a-1", 1, "", {}],
        { reason: "invalid-error", refused: "error", messageId: "a-1" },
      ],
      [
        "a CALLERROR whose description is not a string",
        [4, "a-1", "InternalError", 1, {}],
        { reason: "invalid-error", refused: "error", messageId: "a-1" },
      ],
      [
        "a CALLERROR whose details are null",
        [4, "a-1", "InternalError", "", null],
        { reason: "invalid-error", refused: "error", messageId: "a-1" },
      ],
      [
        "a CALLERROR whose details are an array",
        [4, "a-1", "InternalError", "", []],
        { reason: "invalid-error", refused: "error", messageId: "a-1" },
      ],
    ])("reports %s with what is due", (_, frame, refusal) => {
      expect(receive(version, frame)).toEqual([
        { kind: "refused", message: expect.stringMatching(/./), ...refusal },
      ]);
    });
  });

  it.each(["1.6", "2.0.1"] as const)("refuses the messages that %s does not define", (version) => {
    expect([
      ...receive(version, [5, "a-1", "InternalError", "", {}]),
      ...receive(version, [6, "a-1", "NotifyPeriodicEventStream", {}]),
    ]).toEqual([
      expect.objectContaining({ reason: "unsupported-message-type", refused: "result-error" }),
      expect.objectContaining({ reason: "unsupported-message-type", refused: "send" }),
    ]);
  });

  it.each<[string, unknown, object]>([
    [
      "SEND whose payload is an array",
      [6, "a-1", "NotifyPeriodicEventStream", []],
      { reason: "invalid-payload", refused: "send", action: "NotifyPeriodicEventStream" },
    ],
    ["SEND without an action", [6, "a-1", "", {}], { reason: "invalid-action", refused: "send" }],
    ["short SEND", [6, "a-1"], { reason: "invalid-arity", refused: "send" }],
    [
      "CALLRESULTERROR with a long description",
      [5, "a-1", "InternalError", "x".repeat(256), {}],
      { reason: "invalid-error", refused: "result-error" },
    ],
  ])("owes nothing for a refused 2.1 %s", (_, frame, refusal) => {
    expect(receive("2.1", frame)).toEqual([
      { kind: "refused", messageId: "a-1", message: expect.any(String), ...refusal },
    ]);
  });

  // P4-201 and P4-21 Table 7 `string[255]`.
  it.each(modern)("refuses a %s CALLERROR for its long description, and gives it", (version) => {
    const details = { at: 1 };
    const error = (length: number) => [4, "a-1", "InternalError", "x".repeat(length), details];
    expect([...receive(version, error(256)), ...receive(version, error(255))]).toEqual([
      {
        kind: "refused",
        reason: "invalid-error",
        message: expect.stringMatching(/./),
        refused: "error",
        messageId: "a-1",
        longError: { code: "InternalError", description: "x".repeat(256), details },
      },
      expect.objectContaining({ kind: "error", messageId: "a-1" }),
    ]);
  });

  it("gives a 1.6 CALLERROR whatever the length of its description", () => {
    const description = "x".repeat(256);
    expect(receive("1.6", [4, "a-1", "InternalError", description, { at: 1 }])).toEqual([
      { kind: "error", messageId: "a-1", code: "InternalError", description, details: { at: 1 } },
    ]);
  });
});

// P4-201 and P4-21 §7.1.
describe("JSON channel, signed CALLs", () => {
  it.each(
    modern.flatMap((version) => [
      [version, "valid", [2, "a-1", {}, "Reset-Signed", { payload: "x" }]] as const,
      [version, "without an extension", [2, "a-1", [], "Reset-Signed", { payload: "x" }]] as const,
      [version, "without a payload", [2, "a-1", {}, "Reset-Signed", null]] as const,
    ]),
  )("drops a %s one that is %s", (version, _, frame) => {
    expect(receive(version, frame)).toEqual([]);
  });

  it.each(
    modern.flatMap((version) => [
      [
        version,
        "without its suffix",
        [2, "a-1", {}, "Reset", {}],
        "invalid-action",
        "a-1",
      ] as const,
      [
        version,
        "without an id",
        [2, 1, {}, "Reset-Signed", {}],
        "invalid-message-id",
        "-1",
      ] as const,
    ]),
  )("refuses a %s CALL of their length %s", (version, _, frame, reason, messageId) => {
    const due = { kind: "error", messageId, code: "RpcFrameworkError" };
    expect(receive(version, frame)).toEqual([
      expect.objectContaining({ kind: "refused", refused: "call", reason, due }),
    ]);
  });

  it("refuses the arity of one on 1.6, which has none", () => {
    expect(receive("1.6", [2, "a-1", {}, "Reset-Signed", { payload: "x" }])).toEqual([
      expect.objectContaining({ kind: "refused", reason: "invalid-arity" }),
    ]);
  });
});

describe("JSON channel, outgoing", () => {
  const payload = { status: "Accepted" };
  const failure = { code: "InternalError", description: "why", details: { at: 1 } };
  const common: readonly [OutboundMessage, string, unknown][] = [
    [
      { kind: "call", messageId: "1", action: "Reset", payload },
      '[2,"1","Reset",{"status":"Accepted"}]',
      payload,
    ],
    [{ kind: "result", messageId: "1", payload }, '[3,"1",{"status":"Accepted"}]', payload],
    [
      { kind: "error", messageId: "1", ...failure },
      '[4,"1","InternalError","why",{"at":1}]',
      failure.details,
    ],
  ];

  describe.each(editions)("on %s", (version) => {
    it.each(common)("encodes %j", (message, raw, read) => {
      expect(open(version).channel.encode(message)).toEqual({
        ok: true,
        value: { raw, payload: read },
      });
    });
  });

  it.each<[OutboundMessage, string, unknown]>([
    [
      { kind: "send", messageId: "1", action: "Notify", payload },
      '[6,"1","Notify",{"status":"Accepted"}]',
      payload,
    ],
    [
      { kind: "result-error", messageId: "1", ...failure },
      '[5,"1","InternalError","why",{"at":1}]',
      failure.details,
    ],
  ])("encodes %j on 2.1 only", (message, raw, read) => {
    expect(open("2.1").channel.encode(message)).toEqual({
      ok: true,
      value: { raw, payload: read },
    });
    for (const version of ["1.6", "2.0.1"] as const) {
      expect(open(version).channel.encode(message)).toEqual({
        ok: false,
        error: expect.any(TypeError),
      });
    }
  });

  it("gives the payload of the text, reading the caller's object once", () => {
    let reads = 0;
    const source = {
      get type() {
        return ++reads === 1 ? "Hard" : "Soft";
      },
      at: -0,
    };
    const encoded = open("1.6").channel.encode({
      kind: "call",
      messageId: "1",
      action: "Reset",
      payload: source,
    });
    expect(encoded).toStrictEqual({
      ok: true,
      value: { raw: '[2,"1","Reset",{"type":"Hard","at":0}]', payload: { type: "Hard", at: 0 } },
    });
    expect(reads).toBe(1);
  });

  it("gives a payload that no later change of the caller's object reaches", () => {
    const shared = { list: [1, { deep: "a" }] };
    const source = { __proto__: null, once: shared, twice: [shared, -0] };
    const encoded = open("1.6").channel.encode({
      kind: "call",
      messageId: "1",
      action: "Reset",
      payload: source,
    });
    if (!encoded.ok) throw new Error("refused");
    const { raw, payload } = encoded.value;
    (shared.list[1] as { deep: string }).deep = "changed";
    shared.list.push(2);
    source.twice.length = 0;
    expect(payload).toStrictEqual((JSON.parse(raw) as unknown[])[3]);
    expect(raw).toContain('"deep":"a"');
  });

  it("gives a payload whose parts are apart, where those of the caller are one object", () => {
    const leaf = { value: 1 };
    const pair = { left: leaf, right: [leaf] };
    const encoded = open("1.6").channel.encode({
      kind: "call",
      messageId: "1",
      action: "Reset",
      payload: { a: pair, b: pair, c: leaf },
    });
    if (!encoded.ok) throw new Error("refused");
    interface Pair {
      left: { value: number };
      right: { value: number }[];
    }
    const { a, b, c } = encoded.value.payload as unknown as { a: Pair; b: Pair; c: Pair["left"] };
    a.left.value = 2;
    a.right.push({ value: 3 });
    expect([a, b, c]).toStrictEqual([
      { left: { value: 2 }, right: [{ value: 1 }, { value: 3 }] },
      { left: { value: 1 }, right: [{ value: 1 }] },
      { value: 1 },
    ]);
    expect(leaf).toEqual({ value: 1 });
  });

  it("gives the details of an error of any code apart from each other too", () => {
    const shared = { value: 1 };
    const message = { kind: "error", messageId: "1", code: "Custom", description: "" } as const;
    const details = { a: shared, b: shared };
    const encoded = open("1.6").channel.encode({ ...message, details }, true);
    if (!encoded.ok) throw new Error("refused");
    const { a, b } = encoded.value.payload as unknown as Record<"a" | "b", { value: number }>;
    a.value = 2;
    expect(b).toEqual({ value: 1 });
  });

  it.each<[string, OutboundMessage]>([
    [
      "a value JSON drops",
      { kind: "call", messageId: "1", action: "Reset", payload: { type: undefined } },
    ],
    [
      "a payload that cannot be read",
      {
        kind: "result",
        messageId: "1",
        payload: {
          get status() {
            throw new Error("unreadable");
          },
        },
      },
    ],
    ["a payload that is not an object", { kind: "result", messageId: "1", payload: [] }],
    ["an unknown code", { kind: "error", messageId: "1", ...failure, code: "Unheard" }],
    ["a long id", { kind: "call", messageId: longId, action: "Reset", payload: {} }],
  ])("gives a failure for %s, and does not throw", (_, message) => {
    expect(open("2.1").channel.encode(message)).toEqual({
      ok: false,
      error: expect.objectContaining({
        name: "TypeError",
        message: expect.stringMatching(/^Expected a serializable OCPP frame: ./),
      }),
    });
  });

  it("hands texts over to its transport", async () => {
    const { channel, written } = open("1.6");
    await channel.write("text");
    expect(written).toEqual(["text"]);
  });
});
