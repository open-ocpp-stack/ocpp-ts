// Payloads at the four boundaries of a session, and SEND: nothing a validator
// refuses is written, reaches a handler, or settles a call as a success.
import * as fc from "fast-check";
import { describe, expect, it } from "vite-plus/test";
import { call, defineOffer, onCall, onEvent, onSend, send, submit } from "../src/index.js";
import type { Binding, Role } from "../src/index.js";
import { offerInternals } from "../src/rpc/endpoint.js";
import type { OfferInternals } from "../src/rpc/actions.js";
import { createValidator, defineDataTransfer } from "../src/validation/index.js";
import type { VersionSchemas } from "../src/validation/index.js";
import { schemas as schemas16 } from "../src/validation/v16.js";
import { schemas as schemas201 } from "../src/validation/v201.js";
import { schemas as schemas21 } from "../src/validation/v21.js";
import {
  assertProperty,
  isReplay,
  PROPERTY_TEST_TIMEOUT,
  propertySettings,
} from "./property-settings.js";
import { refusedWith } from "./refused-payload.js";
import { openPeer, reported, untyped } from "./session-peer.js";

type SessionVersion = "1.6" | "2.0.1" | "2.1";
type Json = Readonly<Record<string, unknown>>;
interface Exchange {
  readonly action: string;
  readonly request: Json;
  readonly response: Json;
}

const schemaSets: { readonly [V in SessionVersion]: VersionSchemas<V> } = {
  "1.6": schemas16,
  "2.0.1": schemas201,
  "2.1": schemas21,
};
const occurrences = {
  "1.6": "OccurenceConstraintViolation",
  "2.0.1": "OccurrenceConstraintViolation",
  "2.1": "OccurrenceConstraintViolation",
} as const;
const structures = {
  "1.6": "FormationViolation",
  "2.0.1": "ProtocolError",
  "2.1": "ProtocolError",
} as const;

const bootResponse = { status: "Accepted", currentTime: "2026-01-01T00:00:00Z", interval: 60 };
const boot16 = {
  action: "BootNotification",
  request: { chargePointVendor: "Example", chargePointModel: "A" },
  response: bootResponse,
};
const boot2x = {
  action: "BootNotification",
  request: { reason: "PowerUp", chargingStation: { model: "A", vendorName: "Example" } },
  response: bootResponse,
};
const reset = (type: string) => ({
  action: "Reset",
  request: { type },
  response: { status: "Accepted" },
});
const sentBy: { readonly [V in SessionVersion]: { readonly [R in Role]: Exchange } } = {
  "1.6": { station: boot16, csms: reset("Soft") },
  "2.0.1": { station: boot2x, csms: reset("Immediate") },
  "2.1": { station: boot2x, csms: reset("Immediate") },
};
const peerOf = { station: "csms", csms: "station" } as const;

const jsonProfiles = [
  ["1.6", "json", "station"],
  ["1.6", "json", "csms"],
  ["2.0.1", "json", "station"],
  ["2.0.1", "json", "csms"],
  ["2.1", "json", "station"],
  ["2.1", "json", "csms"],
] as const satisfies readonly (readonly [SessionVersion, Binding, Role])[];
const profiles = [
  ...jsonProfiles,
  // The 1.6S messages of a session, which no endpoint can offer yet.
  ["1.6", "soap", "station"],
  ["1.6", "soap", "csms"],
] as const;

const draft4 = { $schema: "http://json-schema.org/draft-04/schema#" };
const turn = () => new Promise<void>((resolve) => setImmediate(resolve));

function peer(
  version: SessionVersion,
  role: Role,
  options: { readonly binding?: Binding; readonly offer?: unknown } = {},
) {
  const written: unknown[][] = [];
  const events: Json[] = [];
  const { session, listener } = openPeer(
    version,
    role,
    async (raw) => {
      written.push(JSON.parse(raw) as unknown[]);
    },
    options as { binding?: "json"; offer?: OfferInternals<SessionVersion> },
  );
  for (const type of ["handler-error", "invalid-payload", "receive-error"] as const) {
    onEvent(session, type, (event) => {
      events.push(reported(event));
    });
  }
  onEvent(session, "frame", ({ direction, messageType }) => {
    if (direction === "outgoing") events.push({ type: "outgoing", messageType });
  });
  const receiveText = async (raw: string) => {
    listener.message(raw);
    await turn();
  };
  return {
    session,
    written,
    events,
    listener,
    receiveText,
    receive: (frame: unknown) => receiveText(JSON.stringify(frame)),
    call: (action: string, request: unknown) =>
      untyped(call, session, action, request) as Promise<unknown>,
    handle: (action: string, handler: (request: never) => unknown) =>
      untyped(onCall, session, action, handler),
  };
}

/** The invalid versions of a payload, with the code of each. */
const invalid = (version: SessionVersion, payload: Json) => {
  const [text] = Object.entries(payload).find(([, value]) => typeof value === "string")!;
  return [
    [{}, occurrences[version]],
    [{ ...payload, extra: 1 }, structures[version]],
    [{ ...payload, [text]: 1 }, "TypeConstraintViolation"],
  ] as const;
};

const invalidRequest = (version: SessionVersion, action: string, code: string, kind = "request") =>
  ({
    ok: false,
    error: {
      kind: "invalid-payload",
      failure: {
        version,
        action,
        kind,
        code,
        diagnostics: expect.arrayContaining([expect.objectContaining({ code })]),
      },
    },
  }) as const;

const invalidResponse = (version: SessionVersion, action: string, code: string) => ({
  ok: false,
  error: {
    kind: "invalid-response",
    message: expect.stringMatching(/./),
    failure: {
      version,
      action,
      kind: "response",
      code,
      diagnostics: expect.arrayContaining([expect.objectContaining({ code })]),
    },
  },
});

const transportFailure = { ok: false, error: { kind: "transport", cause: expect.any(TypeError) } };
const handlerError = (action: string, failure?: object) => [
  {
    type: "handler-error",
    reason: "response",
    messageId: "call-1",
    action,
    ...(failure && { failure }),
  },
  { type: "outgoing", messageType: 4 },
];
const internalError = [[4, "call-1", "InternalError", "", {}]];

describe.each(profiles)("payloads of a %s %s %s", (version, binding, role) => {
  const outgoing = sentBy[version][role];
  const incoming = sentBy[version][peerOf[role]];
  const open = () => peer(version, role, { binding });

  it("travel when they are valid", async () => {
    const caller = open();
    const outcome = caller.call(outgoing.action, outgoing.request);
    expect(caller.written).toEqual([[2, "1", outgoing.action, outgoing.request]]);
    await caller.receive([3, "1", outgoing.response]);
    await expect(outcome).resolves.toEqual({ ok: true, value: outgoing.response });

    const receiver = open();
    const received: unknown[] = [];
    receiver.handle(incoming.action, (request) => {
      received.push(request);
      return incoming.response;
    });
    await receiver.receive([2, "call-1", incoming.action, incoming.request]);
    expect(received).toEqual([incoming.request]);
    expect(receiver.written).toEqual([[3, "call-1", incoming.response]]);
    expect(receiver.events).toEqual([{ type: "outgoing", messageType: 3 }]);
  });

  it("refuse an outgoing request, unwritten", async () => {
    const session = open();
    for (const [request, code] of invalid(version, outgoing.request)) {
      const expected = invalidRequest(version, outgoing.action, code);
      await expect(session.call(outgoing.action, request)).resolves.toEqual(expected);
      const submitted = untyped(submit, session.session, outgoing.action, request);
      await expect((submitted as ReturnType<typeof submit>).outcome).resolves.toEqual(expected);
    }
    expect(session.written).toEqual([]);
    expect(session.events).toEqual([]);
  });

  it("leave no pending call for a request that is refused", async () => {
    const session = open();
    const settled: unknown[] = [];
    const refused = session.call(outgoing.action, {});
    void refused.then((outcome) => settled.push(outcome));
    const expected = invalidRequest(version, outgoing.action, occurrences[version]);
    // Before the caller knows: the id of the refused operation is "1".
    await session.receive([3, "1", outgoing.response]);
    await session.receive([4, "1", "GenericError", "", {}]);
    await expect(refused).resolves.toEqual(expected);
    expect(settled).toEqual([expected]);
    // The next operation has its own id, and the one refused settles nothing.
    const outcome = session.call(outgoing.action, outgoing.request);
    expect(session.written).toEqual([[2, "2", outgoing.action, outgoing.request]]);
    await session.receive([4, "1", "GenericError", "", {}]);
    await session.receive([3, "2", outgoing.response]);
    await expect(outcome).resolves.toEqual({ ok: true, value: outgoing.response });
  });

  it.each([true, false])("refuse an incoming request (handler: %s)", async (hasHandler) => {
    for (const [request, code] of invalid(version, incoming.request)) {
      const session = open();
      const received: unknown[] = [];
      if (hasHandler) session.handle(incoming.action, (given) => received.push(given));
      await session.receive([2, "call-1", incoming.action, request]);
      expect(received).toEqual([]);
      expect(session.written).toEqual([[4, "call-1", code, "", {}]]);
      expect(session.events).toEqual([
        {
          type: "invalid-payload",
          messageType: 2,
          messageId: "call-1",
          action: incoming.action,
          ...refusedWith(code),
        },
        { type: "outgoing", messageType: 4 },
      ]);
    }
  });

  it("refuse an outgoing response, and tell why to the application only", async () => {
    for (const [response, code] of invalid(version, incoming.response)) {
      const session = open();
      session.handle(incoming.action, async () => response);
      await session.receive([2, "call-1", incoming.action, incoming.request]);
      expect(session.written).toEqual(internalError);
      const { failure } = invalidResponse(version, incoming.action, code).error;
      expect(session.events).toEqual(handlerError(incoming.action, failure));
    }
  });

  it("refuse an incoming response", async () => {
    for (const [response, code] of invalid(version, outgoing.response)) {
      const session = open();
      const outcome = session.call(outgoing.action, outgoing.request);
      await session.receive([3, "1", response]);
      await expect(outcome).resolves.toEqual(invalidResponse(version, outgoing.action, code));
      // FR.06 of P2-21: the other editions have no CALLRESULTERROR.
      expect(session.written.slice(1)).toEqual(version === "2.1" ? [[5, "1", code, "", {}]] : []);
    }
  });

  it("refuse an action before its payload", async () => {
    const session = open();
    await expect(session.call(incoming.action, {})).resolves.toEqual({
      ok: false,
      error: { kind: "unsupported-action" },
    });
    await session.receive([2, "call-1", outgoing.action, {}]);
    expect(session.written).toEqual([[4, "call-1", "NotSupported", "", {}]]);
    expect(session.events).toEqual([{ type: "outgoing", messageType: 4 }]);
  });

  it("refuse a __proto__ key of an incoming text", async () => {
    const session = open();
    const polluted = (payload: Json) =>
      JSON.stringify(payload).replace("{", '{"__proto__":{"polluted":true},');
    const received: unknown[] = [];
    session.handle(incoming.action, (request) => received.push(request));
    await session.receiveText(`[2,"call-1","${incoming.action}",${polluted(incoming.request)}]`);
    expect(received).toEqual([]);
    expect(session.written).toEqual([[4, "call-1", structures[version], "", {}]]);

    const outcome = session.call(outgoing.action, outgoing.request);
    await session.receiveText(`[3,"1",${polluted(outgoing.response)}]`);
    await expect(outcome).resolves.toEqual(
      invalidResponse(version, outgoing.action, structures[version]),
    );
    // An own `__proto__` key travels too, so it is refused as well.
    await expect(
      session.call(outgoing.action, JSON.parse(polluted(outgoing.request))),
    ).resolves.toEqual(invalidRequest(version, outgoing.action, structures[version]));
  });
});

describe("the payload that travels is the one checked", () => {
  /** `first` on the first read of the property, `next` on any later one. */
  const changing = (first: unknown, next: unknown) => {
    let reads = 0;
    return () => (reads++ === 0 ? first : next);
  };
  const readers = [
    [
      "a getter",
      (read: () => unknown) => Object.defineProperty({}, "type", { get: read, enumerable: true }),
    ],
    [
      "a proxy",
      (read: () => unknown) =>
        new Proxy(
          { type: "Soft" },
          { get: (target, key) => (key === "type" ? read() : Reflect.get(target, key)) },
        ),
    ],
  ] as const;

  it.each(readers)("in a request with %s", async (_, request) => {
    const csms = peer("1.6", "csms");
    void csms.call("Reset", request(changing("Soft", "Invalid")));
    expect(csms.written).toEqual([[2, "1", "Reset", { type: "Soft" }]]);
    await expect(csms.call("Reset", request(changing("Invalid", "Soft")))).resolves.toMatchObject({
      error: { kind: "invalid-payload", failure: { code: "PropertyConstraintViolation" } },
    });
    expect(csms.written).toHaveLength(1);
  });

  it.each(readers)("in a response with %s", async (_, response) => {
    for (const [first, next, sent] of [
      ["Accepted", "Invalid", [3, "call-1", { type: "Accepted" }]],
      ["Invalid", "Accepted", [4, "call-1", "InternalError", "", {}]],
    ] as const) {
      const station = peer("1.6", "station", {
        // The readers have a `type`: the response of this Reset has one too.
        offer: withSchemas({
          response: {
            Reset: { ...draft4, type: "object", properties: { type: { enum: ["Accepted"] } } },
          },
        }),
      });
      station.handle("Reset", () => response(changing(first, next)));
      await station.receive([2, "call-1", "Reset", { type: "Soft" }]);
      expect(station.written).toEqual([sent]);
    }
  });

  it("whatever happens to the caller's objects afterwards", async () => {
    const texts: string[] = [];
    const { session, listener } = openPeer("1.6", "csms", async (raw) => {
      await turn();
      texts.push(raw);
    });
    const request = { type: "Soft" };
    const submitted = untyped(submit, session, "Reset", request) as ReturnType<typeof submit>;
    request.type = "Invalid";
    await turn();
    await turn();
    listener.message('[3,"1",{"status":"Accepted"}]');
    await expect(submitted.outcome).resolves.toMatchObject({ ok: true });

    const response: Record<string, unknown> = { ...bootResponse };
    untyped(onCall, session, "BootNotification", () => response);
    listener.message(JSON.stringify([2, "call-1", "BootNotification", boot16.request]));
    await Promise.resolve();
    await Promise.resolve();
    response["status"] = "Invalid";
    await turn();
    await turn();
    expect(texts.map((text) => JSON.parse(text) as unknown)).toEqual([
      [2, "1", "Reset", { type: "Soft" }],
      [3, "call-1", bootResponse],
    ]);
  });

  it.each([
    ["an undefined member", { extra: undefined }],
    ["toJSON", { toJSON: () => ({ type: "Soft", status: "Accepted" }) }],
  ])("%s is not encodable, which comes first", async (_, added) => {
    const csms = peer("1.6", "csms");
    // Invalid as well: the encoding is what fails.
    await expect(csms.call("Reset", { type: 1, ...added })).resolves.toEqual(transportFailure);
    expect(csms.written).toEqual([]);
    const station = peer("2.1", "station");
    await expect(
      untyped(send, station.session, "NotifyPeriodicEventStream", added),
    ).resolves.toEqual(transportFailure);
    station.handle("Reset", () => ({ status: "Accepted", ...added }));
    await station.receive([2, "call-1", "Reset", { type: "Immediate" }]);
    expect(station.written).toEqual(internalError);
    expect(station.events).toEqual(handlerError("Reset"));
  });
});

describe("the action of a pending call", () => {
  const listVersion = { listVersion: 1 };

  it("decides of its response, whatever the order", async () => {
    const csms = peer("1.6", "csms");
    const open = () => [csms.call("Reset", { type: "Soft" }), csms.call("GetLocalListVersion", {})];
    const valid = open();
    // The second CALL waits for the first one: its id is not taken yet.
    await csms.receive([3, "2", listVersion]);
    expect(csms.written).toHaveLength(1);
    await csms.receive([3, "1", { status: "Accepted" }]);
    await csms.receive([3, "2", listVersion]);
    await expect(Promise.all(valid)).resolves.toEqual([
      { ok: true, value: { status: "Accepted" } },
      { ok: true, value: listVersion },
    ]);
    const swapped = open();
    await csms.receive([3, "3", listVersion]);
    await csms.receive([3, "4", { status: "Accepted" }]);
    await expect(Promise.all(swapped)).resolves.toMatchObject([
      { error: { kind: "invalid-response", failure: { action: "Reset" } } },
      { error: { kind: "invalid-response", failure: { action: "GetLocalListVersion" } } },
    ]);
  });

  it("is not changed by a response without a call", async () => {
    const csms = peer("1.6", "csms");
    const outcome = csms.call("Reset", { type: "Soft" });
    await turn();
    const before = [...csms.events];
    await csms.receive([3, "unknown", {}]);
    expect(csms.events).toEqual(before);
    await csms.receive([3, "1", { status: "Accepted" }]);
    await expect(outcome).resolves.toMatchObject({ ok: true });
    // Settled: a late response changes nothing.
    await csms.receive([3, "1", {}]);
    expect(csms.events).toEqual(before);
  });

  it("keeps the failures of a response that is not an object", async () => {
    const csms = peer("1.6", "csms");
    const outcome = csms.call("Reset", { type: "Soft" });
    await csms.receive([3, "1", null]);
    await expect(outcome).resolves.toEqual({
      ok: false,
      error: { kind: "invalid-response", message: "CALLRESULT payload is not a JSON object" },
    });
  });
});

describe("payloads of a 2.1 SEND", () => {
  const action = "NotifyPeriodicEventStream";
  const stream = {
    id: 0,
    pending: 0,
    basetime: "2026-01-01T00:00:00Z",
    data: [{ t: 0, v: "10" }],
  };
  const cases = [
    [occurrences["2.1"], {}],
    [structures["2.1"], { ...stream, extra: 1 }],
    ["TypeConstraintViolation", { ...stream, data: [{ t: "0", v: "10" }] }],
  ] as const;

  it("travel when they are valid", async () => {
    const station = peer("2.1", "station");
    await expect(untyped(send, station.session, action, stream)).resolves.toMatchObject({
      ok: true,
    });
    expect(station.written).toEqual([[6, "1", action, stream]]);
    const csms = peer("2.1", "csms");
    const received: unknown[] = [];
    untyped(onSend, csms.session, action, (given: unknown) => void received.push(given));
    await csms.receive([6, "send-1", action, stream]);
    expect(received).toEqual([stream]);
    expect(csms.events).toEqual([]);
  });

  it.each(cases)("are not sent when they are invalid: %s", async (code, payload) => {
    const station = peer("2.1", "station");
    await expect(untyped(send, station.session, action, payload)).resolves.toMatchObject(
      invalidRequest("2.1", action, code, "send"),
    );
    expect(station.written).toEqual([]);
    expect(station.events).toEqual([]);
  });

  it.each(cases)("are reported, unanswered, when they are invalid: %s", async (code, payload) => {
    const csms = peer("2.1", "csms");
    const received: unknown[] = [];
    untyped(onSend, csms.session, action, (given: unknown) => void received.push(given));
    await csms.receive([6, "send-1", action, payload]);
    expect(received).toEqual([]);
    expect(csms.written).toEqual([]);
    expect(csms.events).toEqual([
      {
        type: "invalid-payload",
        messageType: 6,
        messageId: "send-1",
        action,
        ...refusedWith(code),
      },
    ]);
  });
});

describe.each(jsonProfiles)("DataTransfer responses of a %s %s %s", (version, _, role) => {
  const data = (value: string) => ({ ...draft4, type: "string", enum: [value] });
  const offer = offerInternals(
    defineOffer({
      version,
      binding: "json",
      schemas: schemaSets[version],
      extensions: {
        dataTransfer: [
          defineDataTransfer({ vendorId: "A", response: data("a"), required: true }),
          defineDataTransfer({
            vendorId: "A",
            messageId: "m",
            response: data("a-m"),
            required: true,
          }),
          defineDataTransfer({ vendorId: "B", messageId: "m", response: data("b-m") }),
        ],
      },
    } as Parameters<typeof defineOffer<SessionVersion>>[0]),
  );
  const open = () => peer(version, role, { offer });
  const requests = [
    [{ vendorId: "A" }, "a"],
    [{ vendorId: "A", messageId: "m" }, "a-m"],
    [{ vendorId: "B", messageId: "m" }, "b-m"],
  ] as const;
  const answer = (value?: string) => ({
    status: "Accepted",
    ...(value !== undefined && { data: value }),
  });

  it("are checked with the keys of their own call", async () => {
    const session = open();
    const outcomes = [...requests, ...requests].map(([request]) =>
      session.call("DataTransfer", request),
    );
    // The second half gets the data of another registration.
    const others = [...requests.slice(1), requests[0]];
    for (const [index, [, value]] of [...requests, ...others].entries()) {
      await session.receive([3, String(index + 1), answer(value)]);
    }
    await expect(Promise.all(outcomes)).resolves.toEqual([
      ...requests.map(([, value]) => ({ ok: true, value: answer(value) })),
      ...requests.map(() =>
        invalidResponse(version, "DataTransfer", "PropertyConstraintViolation"),
      ),
    ]);
  });

  it("need the data that their registration requires", async () => {
    const session = open();
    const outcomes = [...requests, [{ vendorId: "unregistered" }] as const].map(([request]) =>
      session.call("DataTransfer", request),
    );
    for (const id of ["1", "2", "3", "4"]) await session.receive([3, id, answer()]);
    const missing = invalidResponse(version, "DataTransfer", occurrences[version]);
    const accepted = { ok: true, value: answer() };
    await expect(Promise.all(outcomes)).resolves.toEqual([missing, missing, accepted, accepted]);
  });

  it("are checked with the keys that travelled, whatever the caller does", async () => {
    const session = open();
    const request: Record<string, unknown> = { vendorId: "A", messageId: "m" };
    const first = session.call("DataTransfer", request);
    delete request["messageId"];
    const second = session.call("DataTransfer", request);
    request["vendorId"] = "unregistered";
    let reads = 0;
    const third = session.call("DataTransfer", {
      get vendorId() {
        return reads++ === 0 ? "A" : "unregistered";
      },
    });
    await session.receive([3, "1", answer("a")]);
    await session.receive([3, "2", answer("a-m")]);
    await session.receive([3, "3", answer("a-m")]);
    const refused = invalidResponse(version, "DataTransfer", "PropertyConstraintViolation");
    await expect(Promise.all([first, second, third])).resolves.toEqual([refused, refused, refused]);
  });

  it("are checked before they are sent, whatever the handler does", async () => {
    const session = open();
    const pending: ((value: unknown) => void)[] = [];
    session.handle("DataTransfer", (request: Record<string, unknown>) => {
      request["vendorId"] = "unregistered";
      delete request["messageId"];
      return new Promise((resolve) => pending.push(resolve));
    });
    const values = ["a", "a-m", "b-m", "a-m", "a", "a", undefined, undefined, undefined];
    for (const index of values.keys()) {
      await session.receive([2, `call-${index}`, "DataTransfer", requests[index % 3]![0]]);
    }
    expect(pending).toHaveLength(values.length);
    for (const [index, resolve] of [...pending.entries()].reverse()) {
      resolve(answer(values[index]));
      await turn();
    }
    const ok = (index: number) => [3, `call-${index}`, answer(values[index])];
    const refused = (index: number) => [4, `call-${index}`, "InternalError", "", {}];
    expect(session.written).toEqual([
      ok(8),
      refused(7),
      refused(6),
      refused(5),
      refused(4),
      refused(3),
      ok(2),
      ok(1),
      ok(0),
    ]);
  });
});

/** The 1.6 offer with other schemas, which `defineOffer` does not compile. */
function withSchemas(replaced: {
  readonly [K in "request" | "response"]?: Readonly<Record<string, object>>;
}) {
  return offerInternals(
    defineOffer({
      version: "1.6",
      binding: "json",
      schemas: {
        ...schemas16,
        request: { ...schemas16.request, ...replaced.request },
        response: { ...schemas16.response, ...replaced.response },
      } as typeof schemas16,
    }),
  );
}

describe("a validator that throws", () => {
  const malformed = { ...draft4, type: 1 };
  const requests = { offer: withSchemas({ request: { Reset: malformed } }) };
  const responses = { offer: withSchemas({ response: { Reset: malformed } }) };

  it("throws to the caller of a request", () => {
    const csms = peer("1.6", "csms", requests);
    for (const operation of [call, submit]) {
      expect(() => untyped(operation, csms.session, "Reset", { type: "Soft" })).toThrow(TypeError);
    }
    expect(csms.written).toEqual([]);
    expect(csms.events).toEqual([]);
  });

  it("fails the call of a response", async () => {
    const csms = peer("1.6", "csms", responses);
    const outcome = csms.call("Reset", { type: "Soft" });
    await csms.receive([3, "1", { status: "Accepted" }]);
    await expect(outcome).resolves.toEqual({
      ok: false,
      error: { kind: "invalid-response", message: expect.stringMatching(/./) },
    });
  });

  it.each([true, false])("refuses a CALL (handler: %s)", async (hasHandler) => {
    const station = peer("1.6", "station", requests);
    const received: unknown[] = [];
    if (hasHandler) station.handle("Reset", (request) => received.push(request));
    await station.receive([2, "call-1", "Reset", { type: "Soft" }]);
    expect(received).toEqual([]);
    expect(station.written).toEqual(internalError);
    expect(station.events).toEqual([
      { type: "receive-error" },
      { type: "outgoing", messageType: 4 },
    ]);
  });

  it("refuses the response of a handler", async () => {
    const station = peer("1.6", "station", responses);
    station.handle("Reset", () => ({ status: "Accepted" }));
    await station.receive([2, "call-1", "Reset", { type: "Soft" }]);
    expect(station.written).toEqual(internalError);
    expect(station.events).toEqual(handlerError("Reset"));
  });

  it("refuses a SEND, in both directions", async () => {
    const action = "NotifyPeriodicEventStream";
    const offer = offerInternals(
      defineOffer({
        version: "2.1",
        binding: "json",
        schemas: {
          ...schemas21,
          send: { ...schemas21.send, [action]: malformed },
        } as typeof schemas21,
      }),
    );
    const station = peer("2.1", "station", { offer });
    await expect(untyped(send, station.session, action, {})).rejects.toThrow(TypeError);
    expect(station.written).toEqual([]);
    const csms = peer("2.1", "csms", { offer });
    const received: unknown[] = [];
    untyped(onSend, csms.session, action, (given: unknown) => void received.push(given));
    await csms.receive([6, "send-1", action, {}]);
    expect(received).toEqual([]);
    expect(csms.written).toEqual([]);
    expect(csms.events).toEqual([{ type: "receive-error" }]);
  });
});

describe("a handler", () => {
  it(
    "only gets the requests that the validator accepts",
    async () => {
      const validator = createValidator({ version: "1.6", schemas: schemas16 });
      const calls: { accepted: number; refused: number } = { accepted: 0, refused: 0 };
      const payload = fc.oneof(
        fc.dictionary(fc.string(), fc.jsonValue()),
        fc.record({ type: fc.constantFrom("Soft", "Hard", "soft") }),
        fc.record(
          {
            type: fc.oneof(fc.constantFrom("Soft", "Hard"), fc.jsonValue()),
            extra: fc.jsonValue(),
          },
          { requiredKeys: [] },
        ),
      );
      await assertProperty(
        fc.property(payload, (request) => {
          const text = JSON.stringify(request);
          const valid = validator.validate("Reset", "request", JSON.parse(text)).ok;
          calls[valid ? "accepted" : "refused"]++;
          const { session, listener } = openPeer("1.6", "station", async () => {});
          const received: unknown[] = [];
          untyped(onCall, session, "Reset", (given: unknown) => {
            received.push(given);
            return { status: "Accepted" };
          });
          listener.message(`[2,"call-1","Reset",${text}]`);
          expect(received).toEqual(valid ? [JSON.parse(text)] : []);
        }),
        300,
      );
      if (isReplay(propertySettings())) return;
      expect(calls.accepted).toBeGreaterThan(20);
      expect(calls.refused).toBeGreaterThan(100);
    },
    PROPERTY_TEST_TIMEOUT,
  );
});
