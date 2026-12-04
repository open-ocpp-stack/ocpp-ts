// What a session makes of a CALLRESULTERROR, and why errors answer no error for ever, T65.
import { describe, expect, it } from "vite-plus/test";
import {
  createCsms,
  createStation,
  defineOffer,
  onCall,
  onEvent,
  callError,
} from "../src/index.js";
import type { CapturedContent, Role } from "../src/index.js";
import { offerInternals } from "../src/rpc/endpoint.js";
import { createVirtualTime } from "../src/testing/index.js";
import { connectMemory, createMemoryLink } from "../src/transports/memory.js";
import { schemas as schemas21 } from "../src/validation/v21.js";
import {
  capturing,
  everywhere,
  exchanges,
  offerAnswering,
  offers,
  open,
  roles,
  turn,
} from "./call-result-error-peer.js";
import { peerOf, watchRejections } from "./rpc-integration-pair.js";
import { reported, untyped, unwrap } from "./session-peer.js";

watchRejections();

const offerOptions21 = { version: "2.1", binding: "json", schemas: schemas21 };
const code = "TypeConstraintViolation";
const details = { at: ["status"] };
const resultError = (id: string) => [5, id, code, "why", details];

describe.each(everywhere)("on $version, a $role", ({ version, role, answers }) => {
  it("tells of a CALLRESULTERROR on 2.1 only, and answers none", async () => {
    const x = open(version, role);
    const operation = x.submit();
    await x.receive(resultError("1"));
    expect(x.faults()).toEqual([
      answers
        ? { type: "call-result-error", messageId: "1", code }
        : {
            type: "refused-frame",
            reason: "unsupported-message-type",
            messageType: 5,
            messageId: "1",
          },
    ]);
    expect(x.written).toHaveLength(1);
    expect(operation.state).toBe("awaiting-response");
  });
});

describe.each(roles)("on 2.1, a %s", (role) => {
  const own = exchanges[role]("2.1");
  const { action, request, response } = exchanges[peerOf[role]]("2.1");
  const incoming = (id: string) => [2, id, action, request];
  const told = (messageId: string, known = true) => ({
    type: "call-result-error",
    messageId,
    ...(known && { action }),
    code,
  });

  it("is told of the CALLRESULT that its peer refuses, each time, and does no more", async () => {
    const x = open("2.1", role);
    const given: unknown[] = [];
    x.handle((...values: unknown[]) => {
      given.push(values);
      return response;
    });
    await x.receive(incoming("a-1"));
    await x.receive(resultError("a-1"), resultError("a-1"));
    expect(x.written).toEqual([[3, "a-1", response]]);
    expect(x.faults()).toEqual([told("a-1"), told("a-1")]);
    expect(given).toHaveLength(1);
    expect(x.trace()).toEqual([
      "incoming 2",
      "outgoing 3",
      "incoming 5",
      "call-result-error",
      "incoming 5",
      "call-result-error",
    ]);
    expect(x.all.map(({ sequence }) => sequence)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    // Its id is free, and its handler still there.
    await x.receive(incoming("a-1"));
    expect(x.written).toHaveLength(2);
  });

  it("tells of the code alone, and captures nothing, by default", async () => {
    const x = open("2.1", role);
    await x.receive(resultError("a-1"));
    const event = x.all.at(-1);
    expect(event?.type).toBe("call-result-error");
    for (const peerContent of ["description", "details"]) {
      expect(event).not.toHaveProperty(peerContent);
    }
  });

  it("captures the description and the details, which no listener can change", async () => {
    const captured: CapturedContent[] = [];
    const x = open("2.1", role, { offer: capturing((content) => void captured.push(content)) });
    await x.receive(resultError("a-1"));
    const event = x.all.at(-1);
    expect(captured).toEqual([
      { type: "call-result-error", event, code, description: "why", details },
    ]);
    // The very event of the listeners.
    expect(captured[0]?.event).toBe(event);
    const content = captured[0] as CapturedContent & { readonly type: "call-result-error" };
    expect(
      [content, content.details, content.details?.["at"]].every((part) => Object.isFrozen(part)),
    ).toBe(true);
  });

  it.each([
    ["a secret", "Bearer abc"],
    ["a long string", "x".repeat(10_000)],
    ["a code of 1.6 only", "FormationViolation"],
    ["an empty code", ""],
  ])("tells of %s as a non-standard code, which only the capture gets", async (_, peerCode) => {
    const captured: CapturedContent[] = [];
    const x = open("2.1", role, { offer: capturing((content) => void captured.push(content)) });
    await x.receive([5, "a-1", peerCode, "why", details]);
    const event = x.all.at(-1);
    expect(reported(event as never)).toStrictEqual({
      type: "call-result-error",
      messageId: "a-1",
      code: "non-standard",
    });
    if (peerCode !== "") expect(JSON.stringify(x.all)).not.toContain(peerCode);
    expect(captured).toEqual([
      { type: "call-result-error", event, code: peerCode, description: "why", details },
    ]);
  });

  it("captures the code and the description without details beyond the bounds of a payload", async () => {
    const captured: CapturedContent[] = [];
    const x = open("2.1", role, { offer: capturing((content) => void captured.push(content)) });
    let deep: unknown = {};
    for (let level = 0; level < 200; level += 1) deep = { deep };
    await x.receive([5, "a-1", code, "why", deep]);
    expect(x.faults()).toEqual([told("a-1", false)]);
    expect(captured).toEqual([
      { type: "call-result-error", event: x.all.at(-1), code, description: "why" },
    ]);
    expect(captured[0]).not.toHaveProperty("details");
  });

  it("captures the raw non-standard code of oversize details, which the event does not tell", async () => {
    const captured: CapturedContent[] = [];
    const x = open("2.1", role, { offer: capturing((content) => void captured.push(content)) });
    let deep: unknown = {};
    for (let level = 0; level < 200; level += 1) deep = { deep };
    await x.receive([5, "a-1", "VendorSpecificFault", "why", deep]);
    expect(reported(x.all.at(-1) as never)).toStrictEqual({
      type: "call-result-error",
      messageId: "a-1",
      code: "non-standard",
    });
    expect(captured).toEqual([
      {
        type: "call-result-error",
        event: x.all.at(-1),
        code: "VendorSpecificFault",
        description: "why",
      },
    ]);
    expect(Object.isFrozen(captured[0])).toBe(true);
  });

  it.each([
    ["captures", 50_000, true],
    ["does not capture", 50_001, false],
  ])("%s flat details of %i values, and tells of them", async (_, size, kept) => {
    const captured: CapturedContent[] = [];
    const x = open("2.1", role, { offer: capturing((content) => void captured.push(content)) });
    const flat = Object.fromEntries(Array.from({ length: size }, (_, key) => [`k${key}`, key]));
    await x.receive([5, "a-1", code, "why", flat]);
    expect(x.faults()).toEqual([told("a-1", false)]);
    expect(captured).toHaveLength(1);
    expect(Object.hasOwn(captured[0] as object, "details")).toBe(kept);
  });

  it.each([
    [
      "throws",
      () => {
        throw new Error("capture");
      },
    ],
    ["rejects", () => Promise.reject(new Error("capture"))],
  ])("goes on when its capture %s", async (_, capture) => {
    const x = open("2.1", role, { offer: capturing(capture as () => void) });
    x.handle(() => response);
    await x.receive(resultError("a-1"));
    await x.receive(incoming("a-2"));
    expect(x.faults()).toEqual([told("a-1", false)]);
    expect(x.written).toEqual([[3, "a-2", response]]);
  });

  it("knows no action for an id to which it gave no CALLRESULT", async () => {
    const x = open("2.1", role);
    // No handler: NotSupported.
    await x.receive(incoming("a-1"));
    x.handle(() => callError("InternalError"));
    await x.receive(incoming("a-2"));
    await x.receive(...["a-1", "a-2", "other"].map(resultError));
    expect(x.written).toEqual([
      [4, "a-1", "NotSupported", "", {}],
      [4, "a-2", "InternalError", "", {}],
    ]);
    expect(x.faults()).toEqual(["a-1", "a-2", "other"].map((id) => told(id, false)));
  });

  it("knows its CALLRESULT from the start of its write", async () => {
    const x = open("2.1", role, {
      write: async ([type, id]) => {
        if (type === 3) x.listener.message(JSON.stringify(resultError(String(id))));
      },
    });
    x.handle(() => response);
    await x.receive(incoming("a-1"));
    expect(x.faults()).toEqual([told("a-1")]);
    expect(x.trace()).toEqual(["incoming 2", "incoming 5", "call-result-error", "outgoing 3"]);
  });

  it("knows no CALLRESULT that was not handed over to be written", async () => {
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    const x = open("2.1", role, { limits: { maxMessages: 1 }, write: () => held });
    x.handle(() => response);
    // The first is being written, the second waits, and there is no room for the third.
    await x.receive(...["a-1", "a-2", "a-3"].map(incoming));
    await x.receive(...["a-1", "a-2", "a-3"].map(resultError));
    release();
    await turn();
    await x.receive(...["a-2", "a-3"].map(resultError));
    expect(x.written).toEqual(["a-1", "a-2"].map((id) => [3, id, response]));
    expect(x.faults()).toEqual([
      { type: "queue-full", messageType: 3, messageId: "a-3", bound: "messages" },
      { type: "write-failure", messageType: 3, messageId: "a-3" },
      told("a-1"),
      told("a-2", false),
      told("a-3", false),
      told("a-2"),
      told("a-3", false),
    ]);
  });

  it("keeps its ids and those of its peer apart", async () => {
    const x = open("2.1", role);
    const outcome = x.call();
    await x.receive(resultError("1"));
    x.handle(() => response);
    await x.receive(incoming("1"), resultError("1"));
    await x.receive([3, "1", own.response]);
    await expect(outcome).resolves.toEqual({ ok: true, value: own.response });
    await x.receive(resultError("1"));
    expect(x.faults()).toEqual([told("1", false), told("1", false), told("1")]);
    expect(x.written).toEqual([
      [2, "1", own.action, own.request],
      [3, "1", response],
    ]);
  });

  it.each([
    ["description", [5, "a-1", code, "x".repeat(256), {}]],
    ["details", [5, "a-1", code, "", null]],
    ["arity", [5, "a-1", code]],
  ])("is told of a refused frame only when the codec refuses its %s", async (_, frame) => {
    const x = open("2.1", role);
    x.handle(() => response);
    await x.receive(incoming("a-1"));
    await x.receive(frame);
    expect(x.written).toHaveLength(1);
    expect(x.faults()).toEqual([
      expect.objectContaining({ type: "refused-frame", messageType: 5, messageId: "a-1" }),
    ]);
  });

  it("knows a CALLRESULT from the start of its write, even one that the transport rejects", async () => {
    const x = open("2.1", role, { write: () => Promise.reject(new Error("gone")) });
    x.handle(() => response);
    await x.receive(incoming("a-1"));
    await x.receive(resultError("a-1"));
    expect(x.faults()).toEqual([
      { type: "write-failure", messageType: 3, messageId: "a-1" },
      told("a-1"),
    ]);
  });

  it("remembers its last 256 CALLRESULTs", async () => {
    const x = open("2.1", role);
    x.handle(() => response);
    for (let id = 0; id <= 256; id += 1) await x.receive(incoming(`a-${id}`));
    await x.receive(...["a-0", "a-1", "a-256"].map(resultError));
    expect(x.written).toHaveLength(257);
    expect(x.faults()).toEqual([told("a-0", false), told("a-1"), told("a-256")]);
  });

  it("remembers none of another connection", async () => {
    const { scheduler } = createVirtualTime();
    const only = { offers: [offers["2.1"]] as const, scheduler };
    const [station, csms] = [createStation(only), createCsms(only)];
    const connectAgain = () => {
      // A loop fails the test and does not hang it.
      const link = createMemoryLink({
        scheduler,
        intercept: ({ index }) => ({ kind: index > 20 ? "drop" : "deliver" }),
      });
      const session = unwrap(connectMemory(station, csms, { link }))[role];
      const events: unknown[] = [];
      untyped(onCall, session, action, () => response);
      onEvent(session, "call-result-error", (event) => void events.push(event.action));
      return {
        events,
        receive: async (frame: unknown) => {
          await link[peerOf[role]].write(JSON.stringify(frame));
          await turn();
        },
      };
    };
    const [before, after] = [connectAgain(), connectAgain()];
    await before.receive(incoming("a-1"));
    await after.receive(resultError("a-1"));
    await before.receive(resultError("a-1"));
    expect(after.events).toEqual([undefined]);
    expect(before.events).toEqual([action]);
  });
});

// At most one CALLRESULTERROR per CALL and connection: no loop, whatever the peer does.
describe("a CALLRESULTERROR", () => {
  it("ends the exchange of two sessions whose validations disagree", async () => {
    const refusing = (role: Role) =>
      offerAnswering("2.1", (action) =>
        action === exchanges[role]("2.1").action
          ? { ok: false, error: { code: "ProtocolError" } }
          : undefined,
      );
    // Far more than their frames: a loop fails the test and does not hang it.
    let left = 100;
    const ends: Record<Role, ReturnType<typeof open>> = {
      station: open("2.1", "station", {
        offer: refusing("station"),
        write: async (frame) => {
          if (--left > 0) ends.csms.listener.message(JSON.stringify(frame));
        },
      }),
      csms: open("2.1", "csms", {
        offer: refusing("csms"),
        write: async (frame) => {
          if (--left > 0) ends.station.listener.message(JSON.stringify(frame));
        },
      }),
    };
    for (const role of roles) ends[role].handle(() => exchanges[peerOf[role]]("2.1").response);
    const outcomes = roles.map((role) => ends[role].call());
    for (const outcome of outcomes) {
      await expect(outcome).resolves.toMatchObject({ error: { kind: "invalid-response" } });
    }
    await turn();
    for (const role of roles) {
      const { written, faults } = ends[role];
      expect(written.map(([type]) => type).toSorted()).toEqual([2, 3, 5]);
      expect(faults()).toEqual(
        expect.arrayContaining([
          { type: "invalid-response", messageId: "1", action: exchanges[role]("2.1").action },
          {
            type: "call-result-error",
            messageId: "1",
            action: exchanges[peerOf[role]]("2.1").action,
            code: "ProtocolError",
          },
        ]),
      );
      expect(faults()).toHaveLength(2);
    }
  });

  const answersOf: readonly (readonly [string, (id: string) => readonly unknown[]])[] = [
    ["an invalid CALLRESULT", (id) => [3, id, {}]],
    ["a malformed CALLRESULT", (id) => [3, id]],
    ["a CALLERROR", (id) => [4, id, "InternalError", "", {}]],
    ["a malformed CALLERROR", (id) => [4, id]],
    ["a CALLRESULTERROR", (id) => [5, id, "InternalError", "", {}]],
    ["a malformed CALLRESULTERROR", (id) => [5, id]],
  ];
  const hostile = answersOf.flatMap(([name, answer]) =>
    roles.flatMap((role) =>
      ["its id", "a fresh id", "the id of the CALL in flight"].map((id) => ({
        name,
        answer,
        role,
        id,
      })),
    ),
  );

  it.each(hostile)(
    "of a $role that its peer answers by $name with $id is the last",
    async ({ answer, role, id }) => {
      const { response } = exchanges[peerOf[role]]("2.1");
      let fresh = 0;
      let received = 0;
      const x = open("2.1", role, {
        write: async ([type, messageId]) => {
          // Far more than the CALLs: a loop fails the test and does not hang it.
          if (type !== 2 && ++received > 500) return;
          const current = x.sent(2).length;
          const ids = { "its id": messageId, "a fresh id": `f-${++fresh}` };
          const given = String(ids[id as keyof typeof ids] ?? current);
          const texts =
            type === 2
              ? [[3, messageId, {}]]
              : // Both what this side refused and what it gave.
                [answer(given), answer(given)];
          for (const text of texts) x.listener.message(JSON.stringify(text));
        },
      });
      x.handle(() => response);
      const { action, request } = exchanges[peerOf[role]]("2.1");
      for (let round = 0; round < 3; round += 1) {
        const outcome = x.call();
        await x.receive([2, `a-${round}`, action, request]);
        await expect(outcome).resolves.toMatchObject({ error: { kind: "invalid-response" } });
      }
      await turn();
      // Three CALLs sent, and three received.
      expect([2, 3, 5].map((type) => x.sent(type).length)).toEqual([3, 3, 3]);
      expect(x.written).toHaveLength(9);
    },
  );
});

describe("the capture of an offer", () => {
  it.each([true, {}, "capture"])("is a function, not %j", (capture) => {
    expect(() => untyped(defineOffer, { ...offerOptions21, capture })).toThrow(
      new TypeError("The capture of an offer must be a function"),
    );
  });

  it("is kept by the offer", () => {
    const capture = () => {};
    const offer = untyped(defineOffer, { ...offerOptions21, capture }) as never;
    expect(offerInternals(offer).capture).toBe(capture);
    expect(offerInternals(untyped(defineOffer, offerOptions21) as never)).not.toHaveProperty(
      "capture",
    );
  });
});
