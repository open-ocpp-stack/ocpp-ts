import { describe, expect, it } from "vite-plus/test";
import { connectMemory, createCsms, createStation, defineOffer, callError } from "../src/index.js";
import type { Clock, HandlerContext, CallError } from "../src/index.js";
import { call, onCall } from "../src/index.js";
import { defineAction } from "../src/validation/index.js";
import { schemas } from "../src/validation/v16.js";
import {
  at,
  editions,
  error,
  fault,
  invalid,
  openHandlers,
  sides,
  stream,
  streamed,
} from "./handler-peer.js";
import { watchRejections } from "./rpc-integration-pair.js";
import { offer16, unwrap } from "./session-peer.js";

watchRejections();

const secret = "the secret of the handler";
const long = "x".repeat(256);
const codes = { "1.6": "FormationViolation", "2.0.1": "FormatViolation", "2.1": "FormatViolation" };
const foreign = { "1.6": "FormatViolation", "2.0.1": "FormationViolation", "2.1": "FormationViolation" }; // prettier-ignore

/** `callError` past its types. */
const anyCallError = (...values: readonly unknown[]) =>
  Reflect.apply(callError, undefined, values) as CallError;

describe.each(sides)("the context of a handler on %s at a %s", (version, role) => {
  it("is frozen, and tells the message, its session and its connection", async () => {
    const { session, action, frame, handle, receive, response, time } = openHandlers(version, role);
    const contexts: HandlerContext[] = [];
    handle((_, context) => {
      contexts.push(context);
      return response;
    });
    await receive(frame());
    await time.advance(1500);
    await receive(frame("a-2"));
    const [first, second] = contexts as [HandlerContext, HandlerContext];
    expect(Reflect.ownKeys(first).sort()).toEqual([
      "action",
      "afterReply",
      "connection",
      "messageId",
      "receivedAt",
      "session",
      "signal",
    ]);
    expect(first).toMatchObject({ messageId: "a-1", action, receivedAt: at });
    expect(first.session).toBe(session);
    expect(first.connection).toEqual({ identity: "station" });
    expect(second).toMatchObject({ messageId: "a-2", receivedAt: "2026-01-01T00:00:01.500Z" });
    expect(second.connection).toBe(first.connection);
    expect(second.signal).not.toBe(first.signal);
    expect([first, first.connection].map(Object.isFrozen)).toEqual([true, true]);
    expect([first.signal.aborted, second.signal.aborted]).toEqual([false, false]);
  });

  it("is dated by the system when the clock is faulty", async () => {
    const clock = { now: () => 0, date: () => new Date(Number.NaN) } satisfies Clock;
    const { frame, handle, receive, written, response } = openHandlers(version, role, {
      clock,
    });
    const dates: string[] = [];
    handle((_, { receivedAt }: HandlerContext) => {
      dates.push(receivedAt);
      return response;
    });
    await receive(frame());
    expect(new Date(dates[0]!).toISOString()).toBe(dates[0]);
    expect(written()).toEqual([[3, "a-1", response]]);
  });
});

it("gives the context to the handler of a SEND", async () => {
  const { session, handleSend, receive } = openHandlers("2.1", "csms");
  const contexts: HandlerContext[] = [];
  handleSend((_, context) => void contexts.push(context));
  await receive([6, "s-1", stream, streamed]);
  expect(contexts[0]).toMatchObject({ messageId: "s-1", action: stream, receivedAt: at });
  expect(contexts[0]!.session).toBe(session);
});

it("gives each side the identity of the connection and a session to call back on", async () => {
  const sessions = unwrap(
    connectMemory(createStation({ offers: [offer16] }), createCsms({ offers: [offer16] }), {
      identity: "CP-7",
    }),
  );
  const identities: string[] = [];
  onCall(sessions.station, "Reset", (_, { connection }) => {
    identities.push(connection.identity);
    return { status: "Accepted" };
  });
  onCall(sessions.csms, "Heartbeat", async (_, { session, connection }) => {
    identities.push(connection.identity);
    unwrap(await call(session, "Reset", { type: "Soft" }));
    return { currentTime: at };
  });
  unwrap(await call(sessions.station, "Heartbeat", {}));
  expect(identities).toEqual(["CP-7", "CP-7"]);
});

describe.each(sides)("a CALL rejected by its handler on %s at a %s", (version, role) => {
  const answer = async (handler: () => unknown) => {
    const opened = openHandlers(version, role);
    opened.handle(handler);
    await opened.receive(opened.frame());
    return opened;
  };

  it.each<[string, (refusal: CallError) => unknown]>([
    ["at once", (refusal) => refusal],
    ["later", async (refusal) => refusal],
  ])("is answered %s with the code, description and details given", async (_, how) => {
    const details = { at: 1, deep: ["a"] };
    for (const refusal of [
      callError("SecurityError", "Not booted", details),
      anyCallError(codes[version], "", {}),
      callError("NotSupported"),
    ]) {
      const { written, faults } = await answer(() => how(refusal));
      const { code, description } = refusal;
      expect(written()).toEqual([error(code, "a-1", description, { ...refusal.details })]);
      expect(faults).toEqual([]);
    }
  });

  const cycle: Record<string, unknown> = {};
  cycle["self"] = cycle;
  it.each<[string, () => unknown]>([
    ["a code of another edition", () => anyCallError(foreign[version], secret)],
    ["no code at all", () => anyCallError(undefined, secret)],
    ["a description that is no text", () => anyCallError("GenericError", 1)],
    ["details that are an array", () => anyCallError("GenericError", "", [])],
    ["details that are null", () => anyCallError("GenericError", "", null)],
    ["details with a cycle", () => anyCallError("GenericError", secret, cycle)],
    ["details with a bigint", () => anyCallError("GenericError", secret, { a: 1n })],
    [
      "details that throw",
      () =>
        anyCallError("GenericError", secret, {
          toJSON() {
            throw new Error(secret);
          },
        }),
    ],
    ["a forged call error", () => ({ ...callError("SecurityError", secret) })],
    ["a proxy of a call error", () => new Proxy(callError("SecurityError", secret), {})],
  ])("gets InternalError, empty, for %s", async (what, handler) => {
    const { written, raws, faults, action } = await answer(handler);
    expect(written()).toEqual([error("InternalError")]);
    expect(raws.join()).not.toContain(secret);
    // Neither is a call error of this SDK, so each is checked as a response.
    const checked = what === "a forged call error" || what === "a proxy of a call error";
    expect(faults).toEqual([(checked ? invalid : fault)("response", action)]);
    expect(JSON.stringify(faults)).not.toContain(secret);
  });

  it.each<[string, () => unknown]>([
    [
      "a thrown call error",
      () => {
        throw callError("SecurityError", secret, { secret });
      },
    ],
    ["a rejected call error", () => Promise.reject(callError("SecurityError", secret))],
    [
      "an error",
      () => {
        throw new Error(secret, { cause: secret });
      },
    ],
  ])("gets InternalError, empty, for %s", async (_, handler) => {
    const { written, raws, faults, action } = await answer(handler);
    expect(written()).toEqual([error("InternalError")]);
    expect(raws.join()).not.toContain(secret);
    expect(faults).toEqual([fault("exception", action)]);
    expect(JSON.stringify(faults)).not.toContain(secret);
  });

  // P4-201 and P4-21 Table 7 `string[255]`; J16 §4.2.3 sets no length.
  it("may have a long description on 1.6 only", async () => {
    const { written, faults, action } = await answer(() => callError("GenericError", long));
    expect(written()).toEqual([
      version === "1.6" ? error("GenericError", "a-1", long) : error("InternalError"),
    ]);
    expect(faults).toEqual(version === "1.6" ? [] : [fault("response", action)]);
  });

  it("is answered with what its details are then, once read", async () => {
    let reads = 0;
    const details = {
      get n() {
        return ++reads;
      },
    };
    const { written } = await answer(() => anyCallError("GenericError", "", details));
    expect(written()).toEqual([error("GenericError", "a-1", "", { n: 1 })]);
  });
});

it.each(editions)("details that JSON changes do not reject a CALL on %s", async (version) => {
  const opened = openHandlers(version, "station");
  opened.handle(() => anyCallError("GenericError", "", { a: undefined }));
  await opened.receive(opened.frame());
  expect(opened.written()).toEqual([error("InternalError")]);
  expect(opened.faults).toEqual([fault("response", "Reset")]);
});

// What the compiler takes there: see « Limits of the compiler » in handler-context.types.ts.
describe.each(editions)("a CALL whose response is empty on %s", (version) => {
  const payload =
    version === "1.6"
      ? { connectorId: 0, errorCode: "NoError", status: "Available" }
      : { timestamp: at, connectorStatus: "Available", evseId: 1, connectorId: 1 };
  const answer = async (value: unknown) => {
    const opened = openHandlers(version, "csms");
    onCall(opened.session as never, "StatusNotification" as never, (() => value) as never);
    await opened.receive([2, "a-1", "StatusNotification", payload]);
    return opened;
  };
  const refusal = callError("SecurityError", secret, { secret });

  it("takes an empty object and a call error", async () => {
    expect((await answer({})).written()).toEqual([[3, "a-1", {}]]);
    const { written, faults } = await answer(refusal);
    expect(written()).toEqual([error("SecurityError", "a-1", secret, { secret })]);
    expect(faults).toEqual([]);
  });

  it.each<[string, unknown]>([
    ["a copy of a call error", { ...refusal }],
    ["a structured clone of a call error", structuredClone(refusal)],
    ["a call error assigned to an object", Object.assign({}, refusal)],
    ["a call error of another edition", anyCallError(foreign[version], secret)],
    ["a number", 1],
    ["a date", new Date(0)],
  ])("gets InternalError, and never an empty response, for %s", async (what, value) => {
    for (const given of [value, Promise.resolve(value)]) {
      const { written, raws, faults } = await answer(given);
      expect(written()).toEqual([error("InternalError")]);
      expect(raws.join()).not.toContain(secret);
      const checked = /(copy|clone|assigned)/.test(what);
      expect(faults).toEqual([(checked ? invalid : fault)("response", "StatusNotification")]);
      expect(JSON.stringify(faults)).not.toContain(secret);
    }
  });
});

it("a vendor response that looks like a call error is a response", async () => {
  const any = { $schema: "http://json-schema.org/draft-04/schema#", type: "object" } as const;
  const action = defineAction({
    action: "VendorPing",
    request: any,
    response: any,
    routes: [{ sender: "csms", receiver: "station" }],
  });
  const offer = defineOffer({
    version: "1.6",
    binding: "json",
    schemas,
    extensions: { actions: [action] },
  });
  const { station, csms } = unwrap(
    connectMemory(createStation({ offers: [offer] }), createCsms({ offers: [offer] })),
  );
  const forged = { kind: "call-error", code: "SecurityError", description: "", details: {} };
  onCall(station, "VendorPing", () => ({ ...forged }));
  await expect(call(csms, "VendorPing", {})).resolves.toEqual({ ok: true, value: forged });
});

it("drops what the handler of a SEND gives, call errors included", async () => {
  const { handleSend, receive, raws, faults } = openHandlers("2.1", "csms");
  handleSend(() => callError("SecurityError"));
  await receive([6, "s-1", stream, streamed]);
  expect([raws, faults]).toEqual([[], []]);
});
