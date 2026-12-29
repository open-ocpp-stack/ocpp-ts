// The messages that an endpoint observes (#428, ADR 0024), over the memory transport:
// a trace is made from the events alone.
import { describe, expect, it, vi } from "vite-plus/test";
import {
  call,
  callResultError,
  connectMemory,
  createCsms,
  createStation,
  defineOffer,
  events,
  onCall,
  onEvent,
  onSend,
  send,
  submit,
} from "../src/index.js";
import {
  onInvalidCall,
  submitUnchecked,
  uncheckedCallError,
  uncheckedResponse,
} from "../src/rpc/testing.js";
import { defineCompatibilityProfile } from "../src/compatibility/index.js";
import type { EndpointEvent, HandlerLimits, SessionEvent } from "../src/index.js";
import { offerInternals } from "../src/rpc/endpoint.js";
import { schemas as schemas16 } from "../src/validation/v16.js";
import { schemas as schemas201 } from "../src/validation/v201.js";
import { schemas as schemas21 } from "../src/validation/v21.js";
import { openPeer, untyped } from "./session-peer.js";

type Observed = Extract<SessionEvent, { type: "message-observed" }>;
type Version = "1.6" | "2.0.1" | "2.1";
const accepted = { status: "Accepted" };
const reset = (version: Version) => ({ type: version === "1.6" ? "Soft" : "Immediate" });
const turn = () => new Promise<void>((resolve) => setImmediate(resolve));
const enumCode = "PropertyConstraintViolation";

/** What an event says but its place and its time. */
const told = ({ type, sequence, at, ...rest }: Observed) => {
  void [type, sequence, at];
  return rest;
};

function peer(
  version: Version,
  role: "station" | "csms" = "station",
  options: {
    observation?: "metadata" | "raw" | "none";
    offer?: unknown;
    handlers?: HandlerLimits;
  } = {},
) {
  const { observation = "raw", offer, handlers } = options;
  const written: string[] = [];
  const seen: Observed[] = [];
  const order: string[] = [];
  const { session, listener } = openPeer(version, role, async (raw) => void written.push(raw), {
    ...(observation !== "none" && { observation }),
    ...(handlers && { handlers }),
    ...(offer !== undefined && { offer: offer as never }),
  });
  for (const type of [
    "frame",
    "refused-frame",
    "message-observed",
    "invalid-payload",
    "invalid-response",
    "late-response",
    "duplicate-call",
    "compatibility",
    "receive-error",
    "overload",
  ] as const) {
    onEvent(session, type, (event) => {
      order.push(type);
      if (event.type === "message-observed") seen.push(event);
    });
  }
  const receive = async (frame: unknown) => {
    const raw = typeof frame === "string" ? frame : JSON.stringify(frame);
    listener.message(raw);
    await turn();
    return raw;
  };
  return { session, written, order, receive, seen, trace: () => seen.splice(0).map(told) };
}

const valid = { verdict: { kind: "valid" } };
const failure = (code: string, path?: string) =>
  expect.objectContaining({
    code,
    diagnostics: [
      path === undefined
        ? expect.not.objectContaining({ instancePath: expect.anything() })
        : expect.objectContaining({ instancePath: path, code }),
    ],
  });

describe("an endpoint without the option", () => {
  it("tells no message, and refuses another value", async () => {
    const { session, listener } = openPeer("1.6", "station", async () => {});
    const seen: unknown[] = [];
    onEvent(session, "message-observed", (event) => void seen.push(event));
    listener.message('[2,"a","Reset",{"type":"Soft"}]');
    listener.message("no JSON");
    await turn();
    expect(seen).toEqual([]);
    const offers = [defineOffer({ version: "2.1", binding: "json", schemas: schemas21 })] as const;
    expect(() => createStation({ offers, observation: "all" as never })).toThrow(TypeError);
  });
});

describe("over both endpoints", () => {
  const connect = (observation?: "metadata" | "raw") => {
    const offers = [defineOffer({ version: "2.1", binding: "json", schemas: schemas21 })] as const;
    const [station, csms] = [
      createStation({ offers, ...(observation && { observation }) }),
      createCsms({ offers, ...(observation && { observation }) }),
    ];
    const streams = [station, csms].map((endpoint) =>
      events(endpoint, { buffer: 100, types: ["message-observed"] }),
    );
    const connected = connectMemory(station, csms, { identity: "CP-1" });
    if (!connected.ok) throw new Error(connected.error.kind);
    const read = async (index: number, count: number) => {
      const read: Extract<EndpointEvent, { type: "message-observed" }>[] = [];
      for (let left = count; left > 0; left -= 1) read.push((await streams[index]!.next()).value!);
      return read;
    };
    return { ...connected.value, read };
  };

  it("gives a trace of each side, with who, when and the text", async () => {
    const { station, csms, read } = connect("raw");
    onCall(csms, "Heartbeat", () => ({ currentTime: "2026-01-01T00:00:00Z" }));
    await call(station, "Heartbeat", {});
    const [sent, answered] = await read(0, 2);
    const [received, answer] = await read(1, 2);
    const messageId = sent!.messageId!;
    const text = `[2,"${messageId}","Heartbeat",{}]`;
    const reply = `[3,"${messageId}",{"currentTime":"2026-01-01T00:00:00Z"}]`;
    const base = { identity: "CP-1", messageId, action: "Heartbeat", ...valid };
    expect(sent).toMatchObject({ ...base, direction: "outgoing", messageType: 2, raw: text });
    expect(received).toMatchObject({ ...base, direction: "incoming", messageType: 2, raw: text });
    expect(answer).toMatchObject({ ...base, direction: "outgoing", messageType: 3, raw: reply });
    expect(answered).toMatchObject({ ...base, direction: "incoming", messageType: 3, raw: reply });
    for (const event of [sent!, received!]) {
      expect(new Date(event.at).toISOString()).toBe(event.at);
      expect(event.connectionId).not.toBe("");
      expect(Object.isFrozen(event.verdict)).toBe(true);
    }
  });

  it("parses no text twice", async () => {
    const parse = vi.spyOn(JSON, "parse");
    const counts: number[] = [];
    for (const observation of [undefined, "metadata", "raw"] as const) {
      const { station, csms } = connect(observation);
      onCall(csms, "Heartbeat", () => ({ currentTime: "2026-01-01T00:00:00Z" }));
      parse.mockClear();
      await call(station, "Heartbeat", {});
      await turn();
      counts.push(parse.mock.calls.length);
    }
    parse.mockRestore();
    expect(counts[0]).toBeGreaterThan(0);
    expect(counts).toEqual([counts[0], counts[0], counts[0]]);
  });

  it("keeps the text out of the metadata", async () => {
    const { station, csms, read } = connect("metadata");
    onCall(csms, "Heartbeat", () => ({ currentTime: "2026-01-01T00:00:00Z" }));
    await call(station, "Heartbeat", {});
    const seen = [...(await read(0, 2)), ...(await read(1, 2))];
    expect(seen.every((event) => !("raw" in event))).toBe(true);
    expect(JSON.stringify(seen)).not.toContain("currentTime");
  });

  it("tells a SEND and a refused response, with the action of the CALL", async () => {
    const { station, csms, read } = connect("metadata");
    onSend(csms, "NotifyPeriodicEventStream", () => {});
    onCall(csms, "Heartbeat", () => ({ currentTime: "2026-01-01T00:00:00Z" }));
    await send(station, "NotifyPeriodicEventStream", {
      id: 1,
      pending: 0,
      basetime: "2026-01-01T00:00:00Z",
      data: [{ t: 0, v: "1" }],
    });
    const operation = submit(station, "Heartbeat", {});
    await operation.outcome;
    await callResultError(station, operation.messageId, "FormatViolation", "x".repeat(300));
    await turn();
    const summary = (await read(1, 4)).map((event) => [
      event.direction,
      event.messageType,
      event.action,
      event.errorCode,
      event.verdict.kind,
    ]);
    expect(summary).toEqual([
      ["incoming", 6, "NotifyPeriodicEventStream", undefined, "valid"],
      ["incoming", 2, "Heartbeat", undefined, "valid"],
      ["outgoing", 3, "Heartbeat", undefined, "valid"],
      ["incoming", 5, "Heartbeat", "InternalError", "valid"],
    ]);
  });
});

describe.each(["1.6", "2.0.1", "2.1"] as const)("the verdict on a CALL, on %s", (version) => {
  const structure = version === "1.6" ? "FormationViolation" : "ProtocolError";
  const incoming = { direction: "incoming", messageType: 2, messageId: "a", action: "Reset" };

  it("is told before its handler, and right after its frame", async () => {
    const station = peer(version);
    untyped(onCall, station.session, "Reset", () => {
      station.order.push("handler");
      return accepted;
    });
    const raw = await station.receive([2, "a", "Reset", reset(version)]);
    expect(station.trace()).toEqual([
      { ...incoming, raw, ...valid },
      { ...incoming, direction: "outgoing", messageType: 3, raw: station.written[0], ...valid },
    ]);
    expect(station.order).toEqual([
      "frame",
      "message-observed",
      "handler",
      "frame",
      "message-observed",
    ]);
  });

  describe.each([
    ["the same request", reset(version), false],
    ["another request", { type: version === "1.6" ? "Hard" : "OnIdle" }, true],
  ])("when a listener of its event has %s received with its id", (_, other, conflicts) => {
    it.each(["metadata", "raw"] as const)("leaves the first one admitted, on %s", async (kind) => {
      const station = peer(version, "station", { observation: kind });
      const requests: unknown[] = [];
      let answer: (response: unknown) => void = () => {};
      untyped(onCall, station.session, "Reset", (request: unknown) => {
        requests.push(request);
        return new Promise((resolve) => (answer = resolve));
      });
      let again = true;
      onEvent(station.session, "message-observed", ({ direction }) => {
        if (!again || direction !== "incoming") return;
        again = false;
        void station.receive([2, "a", "Reset", other]);
      });
      await station.receive([2, "a", "Reset", reset(version)]);
      expect(requests).toEqual([reset(version)]);
      const refusal = '[4,"a","GenericError","",{}]';
      expect(station.written).toEqual(conflicts ? [refusal] : []);
      expect(station.order.filter((type) => type === "duplicate-call")).toHaveLength(
        conflicts ? 0 : 1,
      );
      // The first one still has its place, and its reply.
      answer(accepted);
      await turn();
      expect(station.written.slice(conflicts ? 1 : 0)).toEqual(['[3,"a",{"status":"Accepted"}]']);
      await station.receive([2, "a", "Reset", reset(version)]);
      expect(requests).toHaveLength(2);
    });
  });

  it.each(["none", "metadata", "raw"] as const)(
    "is valid without a handler and beyond a bound, and the answers are the same on %s",
    async (observation) => {
      const station = peer(version, "station", { observation, handlers: { maxInFlight: 1 } });
      await station.receive([2, "a", "Reset", reset(version)]);
      untyped(onCall, station.session, "Reset", () => new Promise(() => {}));
      await station.receive([2, "b", "Reset", reset(version)]);
      await station.receive([2, "c", "Reset", reset(version)]);
      expect(station.written.map((raw) => JSON.parse(raw).slice(0, 3))).toEqual([
        [4, "a", "NotSupported"],
        [4, "c", "GenericError"],
      ]);
      const verdicts = station
        .trace()
        .filter(({ direction }) => direction === "incoming")
        .map(({ messageId, verdict }) => [messageId, verdict]);
      expect(verdicts).toEqual(
        observation === "none" ? [] : ["a", "b", "c"].map((id) => [id, valid.verdict]),
      );
      expect(station.order.slice(-(observation === "none" ? 2 : 3))).toEqual(
        observation === "none" ? ["overload", "frame"] : ["overload", "frame", "message-observed"],
      );
    },
  );

  it("says why it is refused, by validation, by the session or by the codec", async () => {
    const station = peer(version);
    const cut = `${"X".repeat(64)}…`;
    const cases: readonly [unknown, object, string][] = [
      [
        [2, "a", "Reset", { type: "?" }],
        {
          ...incoming,
          verdict: { kind: "refused", code: enumCode, failure: failure(enumCode, "/type") },
        },
        enumCode,
      ],
      [
        [2, "a", "Reset", null],
        {
          ...incoming,
          verdict: { kind: "refused", code: structure, failure: failure(structure, "") },
        },
        structure,
      ],
      [
        [2, "a", "Reset", []],
        {
          ...incoming,
          verdict: {
            kind: "refused",
            reason: "invalid-payload",
            code: structure,
            failure: failure(structure, ""),
          },
        },
        structure,
      ],
      [
        [2, "a", "X".repeat(65), {}],
        {
          ...incoming,
          action: cut,
          cut: ["action"],
          verdict: { kind: "refused", code: "NotImplemented" },
        },
        "NotImplemented",
      ],
      [
        [2, "a", "X", []],
        {
          ...incoming,
          action: "X",
          verdict: { kind: "refused", reason: "invalid-payload", code: "NotImplemented" },
        },
        "NotImplemented",
      ],
    ];
    for (const [frame, expected, errorCode] of cases) {
      const raw = await station.receive(frame);
      const action = "action" in expected ? expected.action : undefined;
      expect(station.trace()).toEqual([
        { raw, ...expected },
        {
          direction: "outgoing",
          messageType: 4,
          messageId: "a",
          action,
          ...("cut" in expected && { cut: expected.cut }),
          errorCode,
          raw: station.written.at(-1),
          ...valid,
        },
      ]);
    }
  });

  it("has no path of the failure in the metadata", async () => {
    const station = peer(version, "station", { observation: "metadata" });
    await station.receive([2, "a", "Reset", { type: "Sideways", secret: 1 }]);
    const [seen] = station.trace();
    expect(seen!.verdict).toMatchObject({ kind: "refused", failure: { code: expect.anything() } });
    expect(JSON.stringify(seen)).not.toMatch(/instancePath|Sideways|secret/);
  });

  // The value of a broken rule is the schema's (#475), but an event keeps only the
  // fields it names: a field added to diagnostics later reaches no event unseen.
  it("tells each diagnostic by its keyword, category and code alone", async () => {
    const station = peer(version, "station", { observation: "metadata" });
    const refusals: unknown[] = [];
    onEvent(station.session, "invalid-payload", (event) => void refusals.push(event));
    await station.receive([2, "a", "Reset", { type: 1 }]);
    const [seen] = station.trace();
    const told = [
      (seen!.verdict as unknown as { failure: { diagnostics: object[] } }).failure.diagnostics,
      (refusals[0] as { failure: { diagnostics: object[] } }).failure.diagnostics,
    ];
    for (const diagnostics of told) {
      expect(diagnostics.map((diagnostic) => Object.keys(diagnostic).sort())).toEqual([
        ["category", "code", "keyword"],
        ["category", "code", "keyword"],
      ]);
    }
    expect(JSON.stringify(told)).not.toMatch(/expected|limit/);
  });

  it("is tolerated when a handler takes it, or when it was sent unchecked", async () => {
    const station = peer(version);
    onInvalidCall(station.session, () => accepted);
    const verdict = { kind: "tolerated", failure: failure(enumCode, "/type") };
    await station.receive([2, "a", "Reset", { type: "?" }]);
    expect(station.trace()).toMatchObject([{ ...incoming, verdict }, valid]);

    const csms = peer(version, "csms");
    untyped(submitUnchecked, csms.session, "Reset", { type: "?" });
    await turn();
    expect(csms.trace()).toEqual([
      {
        ...incoming,
        direction: "outgoing",
        messageId: "1",
        raw: '[2,"1","Reset",{"type":"?"}]',
        verdict,
      },
    ]);
  });

  it("is tolerated in a reply that is not checked, valid or not", async () => {
    const station = peer(version);
    const replies = [
      uncheckedResponse({ status: "?" }),
      uncheckedResponse(accepted),
      uncheckedCallError("Custom"),
      uncheckedCallError("InternalError"),
    ];
    untyped(onCall, station.session, "Reset", () => replies.shift());
    for (const id of ["a", "b", "c", "d"]) await station.receive([2, id, "Reset", reset(version)]);
    const outgoing = station.trace().filter(({ direction }) => direction === "outgoing");
    const reply = { direction: "outgoing", action: "Reset" };
    expect(outgoing).toMatchObject([
      {
        ...reply,
        messageType: 3,
        raw: '[3,"a",{"status":"?"}]',
        verdict: { kind: "tolerated", failure: failure(enumCode, "/status") },
      },
      { ...reply, messageType: 3, verdict: { kind: "valid" } },
      { ...reply, messageType: 4, errorCode: "Custom" },
      { ...reply, messageType: 4, errorCode: "InternalError", verdict: { kind: "valid" } },
    ]);
    expect(outgoing[2]!.verdict).toEqual({ kind: "tolerated" });
  });

  it("is tolerated when a compatibility rule makes it valid, and refused in audit", async () => {
    const kinds: string[] = [];
    for (const mode of ["apply", "audit"] as const) {
      const profile = defineCompatibilityProfile({
        id: "p",
        appliesTo: { versions: [version] },
        rules: [
          {
            id: "null",
            action: "BootNotification",
            direction: "incoming-request",
            path: version === "1.6" ? "/iccid" : "/chargingStation/serialNumber",
            behavior: "remove-null-optional-property",
            reason: "test",
          },
        ],
      });
      const schemas = { "1.6": schemas16, "2.0.1": schemas201, "2.1": schemas21 }[version];
      const offer = offerInternals(
        untyped(defineOffer, {
          version,
          binding: "json",
          schemas,
          compatibility: { mode, profiles: [profile] },
        }) as never,
      );
      const csms = peer(version, "csms", { offer });
      const payload =
        version === "1.6"
          ? { chargePointVendor: "V", chargePointModel: "M", iccid: null }
          : {
              reason: "PowerUp",
              chargingStation: { vendorName: "V", model: "M", serialNumber: null },
            };
      await csms.receive([2, "a", "BootNotification", payload]);
      kinds.push(csms.trace()[0]!.verdict.kind);
      expect(csms.order.slice(0, 3)).toEqual(["frame", "message-observed", "compatibility"]);
    }
    expect(kinds).toEqual(["tolerated", "refused"]);
  });

  it("is InternalError when the validator throws", async () => {
    const offer = offerInternals(
      untyped(defineOffer, {
        version,
        binding: "json",
        schemas: { "1.6": schemas16, "2.0.1": schemas201, "2.1": schemas21 }[version],
      }) as never,
    );
    const validator = {
      ...offer.validator,
      validate: () => {
        throw new Error("broken");
      },
    };
    const station = peer(version, "station", { offer: { ...offer, validator } });
    await station.receive([2, "a", "Reset", {}]);
    expect(station.trace()[0]!.verdict).toEqual({ kind: "refused", code: "InternalError" });
  });

  it("is unchecked for a copy", async () => {
    const station = peer(version);
    untyped(onCall, station.session, "Reset", () => new Promise(() => {}));
    await station.receive([2, "a", "Reset", reset(version)]);
    await station.receive([2, "a", "Reset", reset(version)]);
    expect(station.trace().map(({ verdict }) => verdict.kind)).toEqual(["valid", "unchecked"]);
    expect(station.order.at(-1)).toBe("duplicate-call");
  });

  it("is told of a text that is no frame, with what can be read", async () => {
    const station = peer(version);
    await station.receive("no JSON");
    const [seen] = station.trace();
    const code = version === "1.6" ? undefined : "RpcFrameworkError";
    const verdict = { kind: "refused", reason: "invalid-json", ...(code && { code }) };
    expect(seen).toEqual({ direction: "incoming", raw: "no JSON", verdict });
    await station.receive([2, "i".repeat(40), "Reset", {}]);
    expect(station.trace()[0]).toMatchObject({
      messageType: 2,
      messageId: `${"i".repeat(36)}…`,
      cut: ["messageId"],
      verdict: { kind: "refused", reason: "invalid-message-id" },
    });
    // An id of the peer that ends with the mark is not a cut one.
    const own = `${"i".repeat(35)}…`;
    await station.receive([2, own, "Reset", { type: "?" }]);
    const told = station.trace().find(({ messageId }) => messageId === own);
    expect(told).toBeDefined();
    expect(told).not.toHaveProperty("cut");
  });
});

it("is unchecked for a signed CALL, which the session drops, even malformed", async () => {
  const csms = peer("2.1", "csms");
  const kept = { direction: "incoming", messageType: 2, verdict: { kind: "unchecked" } };
  for (const extension of [{}, 7]) {
    const raw = await csms.receive([
      2,
      "a",
      extension,
      "BootNotification-Signed",
      { payload: "x" },
    ]);
    expect(csms.trace()).toEqual([{ ...kept, messageId: "a", raw }]);
  }
  expect(csms.written).toEqual([]);
});

describe("the verdict on a reply", () => {
  const boot = (csms: ReturnType<typeof peer>) =>
    untyped(call, csms.session, "Reset", reset("2.1")) as Promise<unknown>;
  const reply = { direction: "incoming", messageId: "1", action: "Reset" };

  it("has the action of its CALL, whatever it is", async () => {
    const cases: readonly [unknown, object][] = [
      [[3, "1", accepted], { messageType: 3, ...valid }],
      [
        [3, "1", { status: "?" }],
        {
          messageType: 3,
          verdict: { kind: "refused", code: enumCode, failure: failure(enumCode, "/status") },
        },
      ],
      [[3, "1", null], { messageType: 3, verdict: { kind: "refused", code: "ProtocolError" } }],
      [
        [3, "1", []],
        {
          messageType: 3,
          verdict: { kind: "refused", reason: "invalid-payload", code: "ProtocolError" },
        },
      ],
      [[4, "1", "SecurityError", "", {}], { messageType: 4, errorCode: "SecurityError", ...valid }],
      [
        [4, "1", "GenericError", "x".repeat(300), {}],
        {
          messageType: 4,
          errorCode: "GenericError",
          verdict: { kind: "refused", reason: "invalid-error" },
        },
      ],
    ];
    for (const [frame, expected] of cases) {
      const csms = peer("2.1", "csms");
      void boot(csms);
      await turn();
      const raw = await csms.receive(frame);
      expect(csms.trace()[1]).toEqual({ ...reply, raw, ...expected });
      expect(csms.order[3]).toBe("message-observed");
    }
  });

  it("is unchecked without a CALL, and checked when it is late on 2.1", async () => {
    const csms = peer("2.1", "csms");
    const controller = new AbortController();
    void untyped(call, csms.session, "Reset", reset("2.1"), { signal: controller.signal });
    await turn();
    controller.abort();
    await turn();
    csms.trace();
    await csms.receive([3, "1", { status: "?" }]);
    await csms.receive([3, "1", { status: "?" }]);
    await csms.receive([3, "9", accepted]);
    await csms.receive([3, "9", []]);
    await csms.receive([4, "9", "SecurityError", "", {}]);
    await csms.receive([5, "9", "Nonsense", "", {}]);
    expect(csms.trace()).toMatchObject([
      { ...reply, verdict: { kind: "refused", code: enumCode } },
      { ...reply, direction: "outgoing", messageType: 5, errorCode: enumCode, ...valid },
      { ...reply, verdict: { kind: "unchecked" } },
      { messageId: "9", verdict: { kind: "unchecked" } },
      { messageId: "9", verdict: { kind: "refused", reason: "invalid-payload" } },
      { messageId: "9", messageType: 4, ...valid },
      { messageType: 5, errorCode: "Nonsense", verdict: { kind: "unchecked" } },
    ]);
  });
});
