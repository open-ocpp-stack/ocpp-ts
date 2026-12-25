// What compatibility rules must leave alone: all that a strict session does, what
// any session sends, and SEND.
import { describe, expect, it, vi } from "vite-plus/test";

import type { CompatibilityMode } from "../src/compatibility/index.js";
import { onCall, onEvent, onSend, callError, send, submit } from "../src/index.js";
import type {
  CapturedContent,
  Middleware,
  Operation,
  Result,
  Role,
  SessionEvent,
} from "../src/index.js";
import type { OfferInternals } from "../src/rpc/actions.js";
import type { OfferCompatibility } from "../src/rpc/compatibility.js";
import { createSeededIds, createVirtualTime } from "../src/testing/index.js";
import { everywhere, roles, turn } from "./call-result-error-peer.js";
import { acceptLong, internalsOf, profile, rulesOf } from "./compatibility-offer.js";
import type { Compatibility } from "./compatibility-offer.js";
import {
  at,
  deferred,
  eventTypes,
  sessionEventTypes,
  watchRejections,
} from "./rpc-integration-pair.js";
import type { Deferred, Edition } from "./rpc-integration-pair.js";
import { openPeer, untyped } from "./session-peer.js";

watchRejections();

type Json = Record<string, unknown>;

/** A part of the traffic, which starts and ends with no message in flight. */
interface Step {
  readonly name: string;
  /** Whether it holds a message that strict refuses and a rule is for. */
  readonly deviates?: boolean;
  readonly play: (peer: Peer) => Promise<unknown>;
}

/** What is seen of a session, in order. Payloads and frames are texts. */
type Seen =
  | { readonly written: string }
  | { readonly handled: string; readonly payload: string }
  | { readonly operation: string; readonly outcome: Result<unknown, unknown> }
  | { readonly event: SessionEvent };

type Transcript = readonly { readonly step: string; readonly seen: readonly Seen[] }[];

const ok = { status: "Accepted" };
const stream = { id: 0, pending: 0, basetime: at, data: [{ t: 0, v: "10" }] };
const boot = (version: Edition, sim: object) =>
  version === "1.6"
    ? { chargePointVendor: "v", chargePointModel: "m", ...sim }
    : {
        reason: "PowerUp",
        chargingStation: { vendorName: "v", model: "m", modem: sim },
      };
const reset = (version: Edition) => (version === "1.6" ? "Soft" : "Immediate");

function rulesFor(version: Edition, action?: string) {
  const request = rulesOf("incoming-request", action ?? "DataTransfer");
  const response = rulesOf("incoming-response", action ?? "DataTransfer");
  const modem = version === "1.6" ? "" : "/chargingStation/modem";
  return [
    request.rename("/messageID", "messageId", action, "name"),
    request.removeNull("/messageId", action, "id"),
    request.removeNull("/customData", action, "custom"),
    // Changes a valid request.
    request.rename("/data", "messageId", action, "data"),
    request.removeNull(`${modem}/iccid` as "/", action ?? "BootNotification", "iccid"),
    // Changes a valid request.
    request.rename(`${modem}/imsi` as "/", "iccid", action ?? "BootNotification", "imsi"),
    request.rename("/kind", "type", action ?? "Reset", "kind"),
    response.rename("/State", "status", action, "state"),
    // Changes a valid response, on 2.x.
    response.removeNull("/data", action, "response-data"),
    ...(version === "1.6" ? [] : [acceptLong(action ?? "DataTransfer")]),
  ];
}

/** Two profiles: the rules of one message may come from both. */
function profilesOf(version: Edition, action?: string) {
  const rules = rulesFor(version, action);
  return [profile(version, rules.slice(0, 2), "first"), profile(version, rules.slice(2), "second")];
}

function openPlayed(version: Edition, role: Role, compatibility?: Compatibility) {
  const time = createVirtualTime({ start: new Date(at) });
  const transcript: { step: string; seen: Seen[] }[] = [];
  const note = (seen: Seen) => void transcript.at(-1)?.seen.push(seen);
  const { session, listener } = openPeer(version, role, async (raw) => note({ written: raw }), {
    offer: internalsOf(version, compatibility) as never,
    clock: time.clock,
    scheduler: time.scheduler,
    ids: createSeededIds(24),
    handlers: { maxInFlight: 2, deadlineMs: 5000 },
  });
  for (const type of sessionEventTypes) {
    onEvent(session, type, (event) => note({ event }));
  }

  let slow: Deferred = deferred();
  const behaviors: Readonly<Record<string, () => unknown>> = {
    slow: () => slow.promise,
    throws: () => {
      throw new Error("handler");
    },
    rejects: () => callError("SecurityError", "no", { why: 1 }),
    // A rule of the responses would make it valid.
    deviates: () => ({ State: "Accepted" }),
  };
  const handle = (action: string, respond: (request: Json) => unknown) =>
    untyped(onCall, session, action, (request: Json) => {
      note({ handled: action, payload: JSON.stringify(request) });
      const response = respond(request);
      // No one else has this object.
      request["changed"] = true;
      return response;
    });
  handle("DataTransfer", ({ vendorId }) => (behaviors[vendorId as string] ?? (() => ok))());
  if (role === "csms") {
    handle("BootNotification", () => ({ ...ok, currentTime: at, interval: 60 }));
    if (version === "2.1") {
      untyped(onSend, session, "NotifyPeriodicEventStream", (payload: Json) =>
        note({ handled: "SEND", payload: JSON.stringify(payload) }),
      );
    }
  } else {
    handle("Reset", () => ok);
  }

  const receiveText = async (raw: string) => {
    listener.message(raw);
    await turn();
  };
  const operate = (name: string, action: string, request: unknown) => {
    const operation = untyped(submit, session, action, request) as Operation<unknown>;
    void operation.outcome.then((outcome) => note({ operation: name, outcome }));
    return operation;
  };
  return {
    time,
    receiveText,
    receive: (...frame: readonly unknown[]) => receiveText(JSON.stringify(frame)),
    operate,
    /** A CALL, and the frames that the peer sends once it has its id. */
    async exchange(...frames: readonly (readonly [number, ...unknown[]])[]) {
      const { messageId } = operate("call", "DataTransfer", { vendorId: "v", messageId: "m" });
      await turn();
      for (const [type, ...rest] of frames) {
        await receiveText(JSON.stringify([type, messageId, ...rest]));
      }
      return messageId;
    },
    async send(payload: unknown) {
      const outcome = (await untyped(
        send,
        session,
        "NotifyPeriodicEventStream",
        payload,
      )) as Result<unknown, unknown>;
      note({ operation: "send", outcome });
    },
    async release() {
      slow.resolve(ok);
      slow = deferred();
      await turn();
    },
    async play(steps: readonly Step[]): Promise<Transcript> {
      for (const { name, play } of steps) {
        transcript.push({ step: name, seen: [] });
        await play(this);
        await time.advance(1000);
        await turn();
      }
      return transcript;
    },
  };
}

type Peer = ReturnType<typeof openPlayed>;

function traffic(version: Edition, role: Role): readonly Step[] {
  const modern = version !== "1.6";
  const csms = role === "csms";
  const is21 = version === "2.1";
  const steps: Step[] = [];
  const step = (name: string, play: Step["play"], deviates = false) =>
    void steps.push({ name, play, deviates });
  /** A CALL received with the step's name as its id. */
  const incoming = (name: string, action: string, payload: unknown, deviates = false) =>
    step(name, (peer) => peer.receive(2, name, action, payload), deviates);

  incoming("valid CALL", "DataTransfer", { vendorId: "v" });
  incoming("valid CALL that a rule would change", "DataTransfer", { vendorId: "v", data: "d" });
  incoming("renamed property", "DataTransfer", { vendorId: "v", messageID: "m" }, true);
  incoming("null property", "DataTransfer", { vendorId: "v", messageId: null }, true);
  incoming("two deviations", "DataTransfer", { messageID: null, vendorId: "v", data: "d" }, true);
  incoming(
    "a deviation among others",
    "DataTransfer",
    { vendorId: "v", messageID: "m", x: 1 },
    true,
  );
  incoming("a CALL that no rule changes", "DataTransfer", {}, true);
  if (csms) {
    incoming("valid BootNotification", "BootNotification", boot(version, { imsi: "1" }));
    incoming("null ICCID", "BootNotification", boot(version, { iccid: null }), true);
  } else {
    incoming("valid Reset", "Reset", { type: reset(version) });
    incoming("renamed type", "Reset", { kind: reset(version) }, true);
  }
  incoming("unknown action", "Nope", { vendorId: "v", messageID: "m" });
  if (csms) incoming("unauthorized action", "Reset", { kind: reset(version) });
  else incoming("unauthorized action", "BootNotification", boot(version, { iccid: null }));
  const unhandled = csms ? "Heartbeat" : "ClearCache";
  incoming("no handler", unhandled, {});
  incoming("no handler nor rule, and invalid", unhandled, { messageId: null });
  for (const payload of [null, [{ messageID: "m" }], "messageID", 1, true]) {
    incoming(`payload ${JSON.stringify(payload)}`, "DataTransfer", payload);
  }
  for (const vendorId of ["throws", "rejects", "deviates"]) {
    incoming(`handler that ${vendorId}`, "DataTransfer", { vendorId });
  }
  step("id in flight", async (peer) => {
    await peer.receive(2, "reused", "DataTransfer", { vendorId: "slow" });
    await peer.receive(2, "reused", "DataTransfer", { vendorId: "slow" });
    await peer.receive(2, "reused", "DataTransfer", { vendorId: "v", messageID: "m" });
    await peer.release();
  });
  step("overload", async (peer) => {
    for (const id of ["o-1", "o-2", "o-3"]) {
      await peer.receive(2, id, "DataTransfer", { vendorId: "slow" });
    }
    await peer.release();
  });
  step("handler deadline", async (peer) => {
    await peer.receive(2, "deadline", "DataTransfer", { vendorId: "slow" });
    await peer.time.advance(5000);
    await peer.release();
  });

  const sent = (name: string, action: string, payload: unknown) =>
    step(name, (peer) => peer.receive(6, name, action, payload));
  sent("valid SEND", "NotifyPeriodicEventStream", stream);
  sent("null in a SEND", "NotifyPeriodicEventStream", { ...stream, customData: null });
  sent("null and renamed in a SEND", "NotifyPeriodicEventStream", {
    ...stream,
    messageID: "m",
    messageId: null,
  });
  sent("list of a SEND", "NotifyPeriodicEventStream", []);
  sent("SEND of a CALL action", "DataTransfer", { vendorId: "v", messageID: "m" });

  const deviation = { vendorId: "v", messageID: "m" };
  for (const text of [
    "",
    "not json",
    "null",
    "{}",
    "[]",
    "[2]",
    JSON.stringify([2, "short", "DataTransfer"]),
    JSON.stringify([2, "", "DataTransfer", deviation]),
    JSON.stringify([2, "x".repeat(37), "DataTransfer", deviation]),
    JSON.stringify([2, "long", "DataTransfer", deviation, 1]),
    JSON.stringify([2, "action", 1, deviation]),
    JSON.stringify([9, "type", "DataTransfer", deviation]),
    JSON.stringify([3, "", { State: "Accepted" }]),
  ]) {
    step(`text ${JSON.stringify(text)}`, (peer) => peer.receiveText(text));
  }

  const long = "d".repeat(256);
  const replies = (
    name: string,
    frames: readonly (readonly [number, ...unknown[]])[],
    deviates = false,
  ) => step(name, (peer) => peer.exchange(...frames), deviates);
  replies("valid CALLRESULT", [[3, ok]]);
  replies("valid CALLRESULT on 2.x, with a null", [[3, { ...ok, data: null }]], !modern);
  replies("renamed status", [[3, { State: "Accepted" }]], true);
  replies("a deviating status among others", [[3, { State: "Accepted", x: 1 }]], true);
  replies("a CALLRESULT that no rule changes", [[3, {}]], true);
  for (const payload of [null, [], "State", 1]) {
    replies(`CALLRESULT ${JSON.stringify(payload)}`, [[3, payload]]);
  }
  replies("duplicate CALLRESULT", [
    [3, ok],
    [3, { State: "Accepted" }],
    [3, ok],
  ]);
  replies("CALLERROR", [[4, "SecurityError", "d", { State: 1 }]]);
  replies("too long description", [[4, "SecurityError", long, {}]], modern);
  replies("too long description, and its details", [[4, "SecurityError", long, []]]);
  replies("too long description, and its code", [[4, 1, long, {}]]);
  replies("duplicate too long description", [
    [3, ok],
    [4, "SecurityError", long, {}],
  ]);
  replies("CALLRESULTERROR of a CALL in flight", [
    [5, "FormatViolation", "d", {}],
    [3, ok],
  ]);
  step("unmatched CALLRESULT", (peer) => peer.receive(3, "none", { State: "Accepted" }));
  step("unmatched CALLERROR", (peer) => peer.receive(4, "none", "SecurityError", long, {}));
  step("CALLRESULTERROR", async (peer) => {
    for (const description of ["d", long]) {
      await peer.receive(5, "valid CALL", "FormatViolation", description, { State: 1 });
      await peer.receive(5, "none", "FormatViolation", description, {});
    }
  });
  const late = (name: string, payload: unknown, deviates = false) => {
    step(
      `canceled, then ${name}`,
      async (peer) => {
        const { messageId, cancel } = peer.operate("call", "DataTransfer", { vendorId: "v" });
        await turn();
        cancel("enough");
        await peer.receive(3, messageId, payload);
      },
      deviates,
    );
    step(
      `out of time, then ${name}`,
      async (peer) => {
        const messageId = await peer.exchange();
        await peer.time.advance(30_000);
        await peer.receive(3, messageId, payload);
      },
      deviates,
    );
  };
  late("a valid CALLRESULT", ok);
  late("a deviating CALLRESULT", { State: "Accepted" }, is21);
  late("a null CALLRESULT", null);

  const outgoing = (name: string, action: string, request: unknown) =>
    step(name, async (peer) => void peer.operate(name, action, request));
  outgoing("sent: renamed property", "DataTransfer", { vendorId: "v", messageID: "m" });
  outgoing("sent: null property", "DataTransfer", { vendorId: "v", messageId: null });
  outgoing("sent: unknown action", "Nope", {});
  outgoing("sent: action of the peer", csms ? "BootNotification" : "Reset", {});
  step("sent: canceled in the queue", async (peer) => {
    const first = peer.operate("first", "DataTransfer", { vendorId: "v", data: "d" });
    const second = peer.operate("second", "DataTransfer", { vendorId: "v" });
    await turn();
    second.cancel("enough");
    await peer.receive(3, first.messageId, ok);
  });
  if (is21 && !csms) {
    step("sent: SEND", (peer) => peer.send(stream));
    step("sent: null in a SEND", (peer) => peer.send({ ...stream, customData: null }));
  }
  return steps;
}

const play = (
  version: Edition,
  role: Role,
  compatibility?: Compatibility,
  steps = traffic(version, role),
) => openPlayed(version, role, compatibility).play(steps);

/** In texts as well: the order of the properties counts. */
function expectSame(actual: Transcript, expected: Transcript): void {
  expect(actual).toStrictEqual(expected);
  expect(JSON.stringify(actual)).toBe(JSON.stringify(expected));
}

const eventsOf = (transcript: Transcript) =>
  transcript.flatMap(({ seen }) => seen.flatMap((one) => ("event" in one ? [one.event] : [])));

/** Without the `compatibility` events, and the others numbered as if they were not. */
function withoutCompatibility(transcript: Transcript): Transcript {
  let last = 0;
  return transcript.map(({ step, seen }) => ({
    step,
    seen: seen.flatMap((one): readonly Seen[] => {
      if (!("event" in one)) return [one];
      if (one.event.type === "compatibility") return [];
      return [{ event: { ...one.event, sequence: ++last } }];
    }),
  }));
}

/** By step, whatever the number of the events. */
const unnumbered = (transcript: Transcript) =>
  transcript.map(({ step, seen }) => ({
    step,
    seen: seen.map((one) => ("event" in one ? { event: { ...one.event, sequence: 0 } } : one)),
  }));

describe.each(everywhere)("the traffic of a $version $role", ({ version, role }) => {
  const matching = (mode?: CompatibilityMode): Compatibility => ({
    ...(mode && { mode }),
    profiles: profilesOf(version),
  });

  it("has every kind of outcome in strict, and the events of a session without rules", async () => {
    const transcript = await play(version, role);
    const all = transcript.flatMap(({ seen }) => seen);
    expect(transcript.length).toBeGreaterThan(60);
    for (const { seen, step } of transcript) {
      // What a 2.1 station sends as a stream, and what an older session does not know, is dropped.
      if (!/SEND/.test(step)) expect(seen, step).not.toEqual([]);
    }
    const events = eventsOf(transcript);
    expect(events.map(({ sequence }) => sequence)).toEqual(events.map((_, index) => index + 1));
    expect(new Set(events.map(({ at: time }) => time)).size).toBeGreaterThan(40);
    expect([...new Set(events.map(({ type }) => type))].sort()).toEqual(
      [...sessionEventTypes]
        .sort()
        .filter(
          (type) =>
            !["compatibility", "queue-full", "receive-error", "write-failure"].includes(type) &&
            (type !== "call-result-error" || version === "2.1"),
        ),
    );
    const of = <K extends string>(key: K) =>
      all.filter((seen) => key in seen) as unknown as Record<K, unknown>[];
    expect(of("handled").length).toBeGreaterThan(8);
    const writtenTypes = of("written").map(({ written }) => JSON.parse(String(written))[0]);
    const sends = version === "2.1" && role === "station";
    expect([...new Set(writtenTypes)].sort()).toEqual([
      2,
      3,
      4,
      ...(version === "2.1" ? [5] : []),
      ...(sends ? [6] : []),
    ]);
    const kinds = of("outcome").map(({ outcome }) => {
      const { ok: success, error } = outcome as { ok: boolean; error?: { kind: string } };
      return success ? "ok" : error?.kind;
    });
    expect([...new Set(kinds)].sort()).toEqual([
      "canceled",
      "invalid-payload",
      "invalid-response",
      "ok",
      "outcome-unknown",
      "remote",
      "unsupported-action",
    ]);
  });

  it("is the same twice", async () => {
    expectSame(await play(version, role), await play(version, role));
  });

  it.each<[string, Compatibility]>([
    ["with rules and no mode", matching()],
    ["with rules in strict", matching("strict")],
  ])("is the same %s", async (_label, compatibility) => {
    expectSame(await play(version, role, compatibility), await play(version, role));
  });

  it.each(["audit", "apply"] as const)(
    "is the same in %s, with the rules of an action it does not have",
    async (mode) => {
      const profiles = profilesOf(version, "ChangeAvailability");
      expectSame(await play(version, role, { mode, profiles }), await play(version, role));
    },
  );

  it("is the same in audit but for the compatibility events", async () => {
    const strict = await play(version, role);
    const audit = await play(version, role, matching("audit"));
    expectSame(withoutCompatibility(audit), strict);
    const deviating = traffic(version, role).filter(({ deviates }) => deviates);
    expect(
      audit
        .filter(({ seen }) =>
          seen.some((one) => "event" in one && one.event.type === "compatibility"),
        )
        .map(({ step }) => step),
    ).toEqual(deviating.map(({ name }) => name));
    expect(withoutCompatibility(strict)).toStrictEqual(strict);
  });

  it.each(["audit", "apply"] as const)(
    "is the same in %s without the messages that a rule is for and strict refuses",
    async (mode) => {
      const steps = traffic(version, role).filter(({ deviates }) => !deviates);
      const strict = await play(version, role, undefined, steps);
      expect(strict.length).toBeGreaterThan(50);
      expectSame(await play(version, role, matching(mode), steps), strict);
    },
  );

  it("is not the same in apply with them, and they alone differ", async () => {
    const strict = unnumbered(await play(version, role));
    const apply = unnumbered(await play(version, role, matching("apply")));
    const differing = apply.filter(
      ({ seen }, index) => JSON.stringify(seen) !== JSON.stringify(strict[index]?.seen),
    );
    const deviating = traffic(version, role).filter(({ deviates }) => deviates);
    expect(deviating.length).toBeGreaterThan(8);
    expect(differing.map(({ step }) => step)).toEqual(deviating.map(({ name }) => name));
    const seen = (key: string, transcript: typeof strict) =>
      transcript.flatMap((step) => step.seen.filter((one) => key in one)).length;
    expect(seen("handled", apply)).toBeGreaterThan(seen("handled", strict));
    const successes = (transcript: typeof strict) =>
      transcript.flatMap(({ seen: all }) => all.filter((one) => "outcome" in one && one.outcome.ok))
        .length;
    expect(successes(apply)).toBeGreaterThan(successes(strict));
  });
});

describe("what a session sends is checked as in strict", () => {
  const applied = (version: Edition) =>
    internalsOf(version, { mode: "apply", profiles: profilesOf(version) });

  function open(
    version: Edition,
    role: Role,
    offer: OfferInternals,
    middleware: Middleware[] = [],
  ) {
    const written: string[] = [];
    const events: SessionEvent[] = [];
    const captured: CapturedContent[] = [];
    const capture = (content: CapturedContent) => void captured.push(content);
    const { session, listener } = openPeer(version, role, async (raw) => void written.push(raw), {
      offer: { ...offer, capture } as never,
      middleware,
    });
    for (const type of eventTypes) {
      onEvent(session, type, (event) => {
        if (type !== "frame") events.push(event);
      });
    }
    const receive = async (raw: string) => {
      listener.message(raw);
      await turn();
    };
    return { session, written, events, captured, receive };
  }

  it.each(everywhere)("a CALL, on a $version $role", async ({ version, role }) => {
    const { session, written, events } = open(version, role, applied(version));
    for (const request of [
      { vendorId: "v", messageID: "m" },
      { vendorId: "v", messageId: null },
    ]) {
      // The rules of both directions are for it.
      const operation = untyped(submit, session, "DataTransfer", request) as Operation<unknown>;
      await expect(operation.outcome).resolves.toMatchObject({
        ok: false,
        error: { kind: "invalid-payload", failure: { action: "DataTransfer", kind: "request" } },
      });
    }
    expect(written).toEqual([]);
    expect(events).toEqual([]);
  });

  const through: Middleware = (_context, next) => next();
  it.each(
    everywhere.flatMap((where) => [
      { ...where, with: "no middleware", middleware: [] },
      { ...where, with: "a middleware", middleware: [through] },
    ]),
  )("a response, on a $version $role with $with", async ({ version, role, middleware }) => {
    const { session, written, events, receive } = open(version, role, applied(version), [
      ...middleware,
    ]);
    untyped(onCall, session, "DataTransfer", () => ({ State: "Accepted" }));
    await receive('[2,"a-1","DataTransfer",{"vendorId":"v"}]');
    expect(written).toEqual(['[4,"a-1","InternalError","",{}]']);
    expect(events).toMatchObject([
      { type: "handler-error", reason: "response", action: "DataTransfer" },
    ]);
  });

  it.each(everywhere)("in its own text, on a $version $role", async ({ version, role }) => {
    const { session, written, events, captured, receive } = open(version, role, applied(version));
    const request = { data: "d", vendorId: "v" };
    const operation = untyped(submit, session, "DataTransfer", request) as Operation<unknown>;
    await turn();
    // A rule would make a messageId of `data`.
    expect(written).toEqual(['[2,"1","DataTransfer",{"data":"d","vendorId":"v"}]']);
    expect(request).toEqual({ data: "d", vendorId: "v" });
    operation.cancel();

    const response = version === "1.6" ? { data: "d", ...ok } : { data: null, ...ok };
    untyped(onCall, session, "DataTransfer", () => response);
    const received = '{"messageID":"m","vendorId":"v"}';
    await receive(`[2,"a-1","DataTransfer",${received}]`);
    expect(written.slice(1)).toEqual([`[3,"a-1",${JSON.stringify(response)}]`]);
    expect(events.map(({ type }) => type)).toEqual(["compatibility"]);
    // As received, whatever the rules made of it.
    expect(captured).toMatchObject([
      { original: { messageID: "m" }, normalized: { messageId: "m" } },
    ]);
    const [content] = captured;
    expect(JSON.stringify(content?.type === "compatibility" && content.original)).toBe(received);
  });
});

describe("a SEND is checked as in strict", () => {
  /** No profile can name a SEND action: rules that would take any payload. */
  function lenient(payload: Json) {
    const review = vi.fn<OfferCompatibility["review"]>(({ payload: original, failure }) => ({
      report: { mode: "apply", verdict: "accepted", failure, rules: [], original },
      accepted: payload,
    }));
    const compatibility: OfferCompatibility = { review, reviewLongError: () => undefined };
    return { review, offer: { ...internalsOf("2.1"), compatibility } };
  }

  it.each(roles)("sent or received by a %s", async (role) => {
    const { review, offer } = lenient(stream);
    const written: string[] = [];
    const { session, listener } = openPeer("2.1", role, async (raw) => void written.push(raw), {
      offer: offer as never,
    });
    const types: string[] = [];
    for (const type of eventTypes) onEvent(session, type, () => void types.push(type));
    const requests: unknown[] = [];
    if (role === "csms") {
      untyped(onSend, session, "NotifyPeriodicEventStream", (given: unknown) => {
        requests.push(given);
      });
    }
    const receive = async (action: string, payload: unknown) => {
      listener.message(JSON.stringify([6, "s-1", action, payload]));
      await turn();
    };
    const invalid = { ...stream, customData: null };
    await receive("NotifyPeriodicEventStream", invalid);
    await receive("DataTransfer", { vendorId: "v", messageID: "m" });
    expect(requests).toEqual([]);
    const refused = role === "csms" ? ["frame", "invalid-payload", "frame"] : ["frame", "frame"];
    expect(types).toEqual(refused);
    await receive("NotifyPeriodicEventStream", stream);
    expect(requests).toEqual(role === "csms" ? [stream] : []);
    expect(written).toEqual([]);

    const outcome = untyped(send, session, "NotifyPeriodicEventStream", invalid);
    await expect(outcome).resolves.toMatchObject({
      ok: false,
      error: { kind: role === "station" ? "invalid-payload" : "unsupported-action" },
    });
    expect(written).toEqual([]);
    if (role === "station") {
      await untyped(send, session, "NotifyPeriodicEventStream", stream);
      expect(written).toEqual([JSON.stringify([6, "2", "NotifyPeriodicEventStream", stream])]);
    }
    expect(review).not.toHaveBeenCalled();
    // These rules do run on a CALL.
    listener.message('[2,"c-1","DataTransfer",{}]');
    expect(review).toHaveBeenCalledTimes(1);
    await turn();
  });
});
