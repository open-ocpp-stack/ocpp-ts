// What middleware can neither bypass nor change, whatever it does.
import { describe, expect, it } from "vite-plus/test";
import {
  call,
  connectMemory,
  createCsms,
  createStation,
  onCall,
  onEvent,
  callError,
} from "../src/index.js";
import type { HandlerContext, InboundOutcome, Middleware, SessionEvent } from "../src/index.js";
import { offerInternals } from "../src/rpc/endpoint.js";
import { createInbound } from "../src/rpc/inbound.js";
import { createVirtualTime } from "../src/testing/index.js";
import { createMemoryLink } from "../src/transports/memory.js";
import { at, error, fault, openHandlers, sides, stream, streamed } from "./handler-peer.js";
import { watchRejections } from "./rpc-integration-pair.js";
import { handling, offer16, offer21, untyped, unwrap } from "./session-peer.js";

watchRejections();

type Layer = (context: HandlerContext, next: () => Promise<InboundOutcome>) => unknown;
const never = () => new Promise<never>(() => {});
const send = (id: string, payload: unknown = streamed) => [6, id, stream, payload] as const;

describe.each(sides)("authorization and validation on %s at a %s", (version, role) => {
  it("come before middleware that answers everything, handlers included", async () => {
    let ran = 0;
    const opened = openHandlers(version, role, {
      middleware: [
        async () => {
          ran += 1;
          return { kind: "response", payload: opened.response };
        },
      ],
    });
    const { receive, handle, action, written } = opened;
    handle(() => opened.response);
    const payloadCode = version === "1.6" ? "FormationViolation" : "ProtocolError";
    const missing =
      version === "1.6" ? "OccurenceConstraintViolation" : "OccurrenceConstraintViolation";
    // Actions of the 1.6 Security Whitepaper that the peer of this role only receives.
    const whitepaper = { station: "SecurityEventNotification", csms: "GetLog" }[role];
    const refused: readonly (readonly [string, unknown, string])[] = [
      ["Nothing", {}, "NotImplemented"],
      ["__proto__", {}, "NotImplemented"],
      ["heartbeat", {}, "NotImplemented"],
      [role === "csms" ? "Reset" : "Heartbeat", {}, "NotSupported"],
      [action, { wrong: 1 }, role === "csms" ? payloadCode : missing],
      [action, [], payloadCode],
      [action, null, payloadCode],
      ...(version === "1.6" ? [[whitepaper, {}, "NotSupported"] as const] : []),
    ];
    for (const [name, payload, code] of refused) {
      await receive([2, "a-1", name, payload]);
      expect([name, payload, written().at(-1)]).toEqual([name, payload, error(code)]);
    }
    expect(written()).toHaveLength(refused.length);
    expect(ran).toBe(0);
  });

  it("come before middleware for a SEND, which nothing answers", async () => {
    let ran = 0;
    const { receive, handle, action, raws, faults } = openHandlers(version, role, {
      middleware: [
        async () => {
          ran += 1;
          return callError("SecurityError");
        },
      ],
    });
    handle(() => {
      ran += 1;
    });
    const admitted = version === "2.1" && role === "csms";
    await receive([6, "s-1", "Nothing", {}]);
    await receive([6, "s-2", action, {}]);
    await receive(send("s-3", { wrong: 1 }));
    await receive(send("s-4", []));
    if (!admitted) await receive(send("s-5"));
    expect([ran, raws]).toEqual([0, []]);
    const ids = faults.map((event) => event.type === "invalid-payload" && event.messageId);
    if (admitted) expect(ids).toEqual(["s-3", false, "s-4"]);
  });

  it("check the response of each layer, also under layers that pass it on", async () => {
    const pass: Layer = (_, next) => next();
    const { receive, frame, handle, written, faults, action, response } = openHandlers(
      version,
      role,
      { middleware: [pass, async () => ({ kind: "response", payload: { wrong: 1 } }), pass] },
    );
    handle(() => response);
    await receive(frame());
    expect(written()).toEqual([error("InternalError")]);
    const failure = expect.objectContaining({ version, action, kind: "response" });
    expect(faults).toEqual([{ ...fault("middleware", action), failure }]);
  });

  it("tell why the response of a handler is refused once, not for a layer that throws after", async () => {
    const throwing: Layer = async (_, next) => {
      await next();
      throw new Error("secret");
    };
    const { receive, frame, handle, faults, action } = openHandlers(version, role, {
      middleware: [throwing],
    });
    handle(() => ({ wrong: 1 }));
    await receive(frame());
    const failure = expect.objectContaining({ version, action, kind: "response" });
    expect(faults).toEqual([
      { ...fault("response", action), failure },
      fault("middleware", action),
    ]);
  });
});

/** Middleware that does what it can to leave the bound, and the time it runs. */
const runaways: readonly (readonly [string, Layer, () => unknown])[] = [
  [
    "ends before the handler it runs",
    (_, next) => {
      void next();
      return callError("SecurityError");
    },
    never,
  ],
  ["never ends and runs no handler", never, () => undefined],
  [
    "never ends once the handler has",
    async (_, next) => {
      await next();
      return never();
    },
    () => undefined,
  ],
];

describe.each(runaways)("the bound and the deadline, with middleware that %s", (_, layer, run) => {
  it.each(sides)("hold on %s at a %s", async (version, role) => {
    const opened = openHandlers(version, role, { middleware: [layer] });
    const { receive, frame, handle, time, written, faults, action, response } = opened;
    handle(() => run() ?? response);
    const ids = Array.from({ length: 16 }, (__, n) => `c-${n}`);
    for (const id of ids) await receive(frame(id));
    expect([written(), faults]).toEqual([[], []]);
    await receive(frame("c-16"));
    expect(written()).toEqual([error("GenericError", "c-16")]);
    expect(faults).toEqual([
      { type: "overload", messageType: 2, messageId: "c-16", action, bound: "in-flight" },
    ]);
    await time.advance(29_999);
    expect(written()).toHaveLength(1);
    await time.advance(1);
    expect(written().slice(1)).toEqual(ids.map((id) => error("InternalError", id)));
    expect(faults.slice(1)).toEqual(ids.map((id) => fault("deadline", action, id)));
    expect(time.pending).toBe(0);
    await receive(frame("c-16"));
    expect([written().length, time.pending]).toEqual([17, 1]);
  });

  it("hold for SENDs, with the CALLs, and answer no SEND", async () => {
    const opened = openHandlers("2.1", "csms", { middleware: [layer] });
    const { receive, frame, handle, handleSend, time, written, faults, response } = opened;
    handle(() => run() ?? response);
    handleSend(run);
    for (let n = 0; n < 8; n++) {
      await receive(frame(`c-${n}`));
      await receive(send(`s-${n}`));
    }
    expect([written(), faults]).toEqual([[], []]);
    await receive(send("s-8"));
    await receive(frame("c-8"));
    expect(faults).toEqual([
      { type: "overload", messageType: 6, messageId: "s-8", action: stream, bound: "in-flight" },
      {
        type: "overload",
        messageType: 2,
        messageId: "c-8",
        action: "Heartbeat",
        bound: "in-flight",
      },
    ]);
    expect(written()).toEqual([error("GenericError", "c-8")]);
    await time.advance(30_000);
    expect(written().slice(1)).toEqual(
      Array.from({ length: 8 }, (__, n) => error("InternalError", `c-${n}`)),
    );
    expect(faults.slice(2).map(({ type }) => type)).toEqual(Array(16).fill("handler-error"));
    expect(time.pending).toBe(0);
  });
});

/** What a message is, whatever middleware does to its context and to `next`. */
const changes: readonly (readonly [string, (context: never) => void])[] = [
  ["action", (context: { action: string }) => void (context.action = "Authorize")],
  ["messageId", (context: { messageId: string }) => void (context.messageId = "b-1")],
  ["session", (context: { session: unknown }) => void (context.session = {})],
  ["signal", (context: { signal: unknown }) => void (context.signal = AbortSignal.abort())],
  ["connection", (context: { connection: unknown }) => void (context.connection = {})],
  [
    "identity",
    (context: { connection: { identity: string } }) => void (context.connection.identity = "x"),
  ],
  ["role", (context: { session: { role: string } }) => void (context.session.role = "forged")],
  ["new field", (context: { payload: unknown }) => void (context.payload = {})],
  ["deletion", (context: { action?: string }) => void delete context.action],
];

describe.each(sides)("the message on %s at a %s", (version, role) => {
  it.each(changes)("keeps its context: %s", async (_, change) => {
    let refusals = 0;
    const contexts: unknown[] = [];
    const snapshot = ({
      session,
      action,
      messageId,
      connection: { identity },
    }: HandlerContext) => ({
      session: { ...session },
      action,
      messageId,
      identity,
    });
    const { receive, frame, handle, written, action, response } = openHandlers(version, role, {
      middleware: [
        (context: never, next) => {
          expect(() => change(context)).toThrow(TypeError);
          refusals += 1;
          return next();
        },
      ],
    });
    handle((__, context: HandlerContext) => {
      contexts.push(snapshot(context));
      return response;
    });
    await receive(frame());
    expect(refusals).toBe(1);
    expect(contexts).toEqual([
      {
        session: { version, binding: "json", role },
        action,
        messageId: "a-1",
        identity: "station",
      },
    ]);
    expect(written()).toEqual([[3, "a-1", response]]);
  });

  it("keeps its payload, whatever next is given", async () => {
    const got: unknown[][] = [];
    const { receive, frame, handle, handleSend, written, response } = openHandlers(version, role, {
      middleware: [
        (_: never, next) => untyped(next, { wrong: 1 }, { action: "Authorize" }) as never,
        (_: never, next) => untyped(next, undefined) as never,
      ],
    });
    handle((...values: unknown[]) => {
      got.push(values);
      return response;
    });
    await receive(frame());
    expect(got).toEqual([[frame()[3], expect.objectContaining({ messageId: "a-1" })]]);
    expect(written()).toEqual([[3, "a-1", response]]);
    if (version !== "2.1" || role !== "csms") return;
    handleSend((...values: unknown[]) => void got.push(values));
    await receive(send("s-1"));
    expect(got[1]).toEqual([streamed, expect.objectContaining({ messageId: "s-1" })]);
  });
});

it("the list of an endpoint changed after its creation changes nothing", async () => {
  const ran: string[] = [];
  const layer = (name: string): Middleware => {
    return (_, next) => {
      ran.push(name);
      return next();
    };
  };
  const list = [layer("a"), layer("b")];
  const csms = createCsms({ offers: [offer16], middleware: list });
  list.reverse().push(layer("c"));
  list[0] = async () => callError("SecurityError");
  const sessions = unwrap(connectMemory(createStation({ offers: [offer16] }), csms));
  list.length = 0;
  onCall(sessions.csms, "Heartbeat", () => ({ currentTime: at }));
  expect(await call(sessions.station, "Heartbeat", {})).toEqual({
    ok: true,
    value: { currentTime: at },
  });
  expect(ran).toEqual(["a", "b"]);
});

it("layers run in order around a SEND too, and end in reverse", async () => {
  const order: string[] = [];
  const layer = (name: string): Layer => {
    return async (_, next) => {
      order.push(`${name} in`);
      const outcome = await next();
      order.push(`${name} out ${outcome.kind}`);
      return outcome;
    };
  };
  const { handleSend, receive, raws, faults } = openHandlers("2.1", "csms", {
    middleware: ["a", "b", "c"].map(layer),
  });
  handleSend(() => void order.push("handler"));
  await receive(send("s-1"));
  expect(order).toEqual([
    "a in",
    "b in",
    "c in",
    "handler",
    "c out none",
    "b out none",
    "a out none",
  ]);
  expect([raws, faults]).toEqual([[], []]);
});

describe.each(sides)("event listeners on %s at a %s", (version, role) => {
  it.each<[string, () => unknown]>([
    [
      "throw",
      () => {
        throw new Error("listener");
      },
    ],
    ["reject", () => Promise.reject(new Error("listener"))],
    ["give a call error of the CALL", () => callError("SecurityError")],
    ["give an outcome", async () => ({ kind: "response", payload: {} })],
    ["never end", never],
  ])("that %s change no answer, as middleware does", async (_, listener) => {
    async function run(observed: boolean, middleware: readonly Layer[]) {
      const opened = openHandlers(version, role, { middleware, handlers: { maxInFlight: 1 } });
      const { session, receive, frame, handle, time, written, action, response } = opened;
      let heard = 0;
      if (observed) {
        for (const type of ["frame", "handler-error", "overload", "invalid-payload"] as const) {
          onEvent(session, type, () => {
            heard += 1;
            return listener() as void;
          });
        }
      }
      let given: () => unknown = () => response;
      handle(() => given());
      await receive(frame("a-1"));
      given = () => ({ wrong: 1 });
      await receive(frame("a-2"));
      await receive([2, "a-3", action, { wrong: 1 }]);
      given = never;
      await receive(frame("a-4"));
      await receive(frame("a-5"));
      await time.advance(30_000);
      return { answers: written(), heard };
    }
    const alone = await run(false, []);
    const observed = await run(true, []);
    expect(alone.answers).toHaveLength(5);
    expect(observed.answers).toEqual(alone.answers);
    expect(observed.heard).toBeGreaterThan(5);
    const changed = await run(true, [async () => callError("SecurityError")]);
    expect(changed.answers).toContainEqual(error("SecurityError"));
  });
});

it("the sessions of one endpoint share neither ids, nor the bound, nor the deadline", async () => {
  const time = createVirtualTime();
  const contexts: HandlerContext[] = [];
  const csms = createCsms({
    offers: [offer16],
    scheduler: time.scheduler,
    handlers: { maxInFlight: 1, deadlineMs: 10 },
    middleware: [
      (context) => {
        contexts.push(context);
        return never();
      },
    ],
  });
  const connect = (identity: string) => {
    const answers: unknown[] = [];
    const link = createMemoryLink({
      scheduler: time.scheduler,
      intercept: ({ from, raw }) => {
        if (from === "csms") answers.push(JSON.parse(raw));
        return { kind: "deliver" };
      },
    });
    unwrap(connectMemory(createStation({ offers: [offer16] }), csms, { identity, link }));
    const ask = async (id: string) => {
      await link.station.write(`[2,"${id}","Heartbeat",{}]`);
      await time.advance(0);
    };
    return { answers, ask };
  };
  const [first, second] = [connect("CP-1"), connect("CP-2")];
  await first.ask("a-1");
  await time.advance(5);
  await second.ask("a-1");
  expect(contexts.map(({ connection, messageId }) => [connection.identity, messageId])).toEqual([
    ["CP-1", "a-1"],
    ["CP-2", "a-1"],
  ]);
  expect(contexts[0]!.session).not.toBe(contexts[1]!.session);
  await first.ask("a-2");
  expect([first.answers, second.answers]).toEqual([[error("GenericError", "a-2")], []]);
  await time.advance(5);
  expect(contexts.map(({ signal }) => signal.aborted)).toEqual([true, false]);
  await first.ask("a-2");
  await second.ask("a-2");
  expect(contexts).toHaveLength(3);
  expect(second.answers).toEqual([error("GenericError", "a-2")]);
});

describe("a secret", () => {
  const secret = "s3cr3t-of-the-application";
  const refusal = () => callError("SecurityError", secret, { secret });
  const types = [
    "frame",
    "handler-error",
    "invalid-payload",
    "invalid-response",
    "overload",
    "receive-error",
    "refused-frame",
    "write-failure",
  ] as const satisfies readonly SessionEvent["type"][];
  const carriers: readonly (readonly [string, (signal: AbortSignal) => unknown])[] = [
    [
      "an exception",
      () => {
        throw new Error(secret, { cause: secret });
      },
    ],
    [
      "a thrown string",
      () => {
        throw secret;
      },
    ],
    [
      "a thrown call error",
      () => {
        throw refusal();
      },
    ],
    ["a promise that rejects", () => Promise.reject(new Error(secret))],
    ["a forged call error", () => ({ ...refusal() })],
    ["an invalid response", () => ({ kind: "response", payload: { [secret]: secret }, secret })],
    ["a call error of no edition", () => callError(secret as "SecurityError", secret)],
    [
      "an object that cannot be read",
      () => ({
        get kind() {
          throw new Error(secret);
        },
        get status() {
          throw new Error(secret);
        },
      }),
    ],
    [
      "what a deadline aborts",
      (signal) =>
        new Promise((_, reject) => {
          signal.addEventListener("abort", () => reject(new Error(secret, { cause: signal })));
        }),
    ],
  ];

  async function run(
    side: (typeof sides)[number],
    carrier: (signal: AbortSignal) => unknown,
    where: "handler" | "middleware",
  ) {
    const opened = openHandlers(...side, {
      middleware: [
        async (context: HandlerContext, next: () => Promise<InboundOutcome>) => {
          if (where === "handler") return next();
          await next();
          return carrier(context.signal);
        },
      ] as never,
    });
    const { session, receive, frame, handle, handleSend, time, raws, response } = opened;
    const events: SessionEvent[] = [];
    for (const type of types) onEvent(session, type, (event) => void events.push(event));
    const handler = (_: unknown, { signal }: HandlerContext) =>
      where === "handler" ? carrier(signal) : response;
    handle(handler);
    await receive(frame());
    if (side[0] === "2.1" && side[1] === "csms") {
      handleSend(handler);
      await receive(send("s-1"));
    }
    await time.advance(30_000);
    return { raws, events };
  }

  describe.each(["handler", "middleware"] as const)("in a %s", (where) => {
    it.each(carriers)("reaches no text and no event with %s", async (_, carrier) => {
      for (const side of sides) {
        const { raws, events } = await run(side, carrier, where);
        expect(raws.map((raw) => JSON.parse(raw) as unknown)).toEqual([error("InternalError")]);
        expect(events.map(({ type }) => type)).toContain("handler-error");
        expect(JSON.stringify([raws, events])).not.toContain(secret);
      }
    });

    it("is found by the same search when it is answered on purpose", async () => {
      const give = where === "handler" ? refusal : async () => refusal();
      const { raws, events } = await run(["1.6", "csms"], give, where);
      expect(raws.join()).toContain(secret);
      expect(JSON.stringify(events)).not.toContain(secret);
    });
  });

  it("reaches no text and no event as the reason of an abort", async () => {
    const time = createVirtualTime();
    const events: unknown[] = [];
    const reasons: unknown[] = [];
    const posted: unknown[] = [];
    const inbound = createInbound({
      scope: {
        version: "2.1",
        binding: "json",
        role: "station",
        offer: offerInternals(offer21) as never,
      },
      handlers: new Map([
        [
          "Reset",
          (_: unknown, { signal }: { readonly signal: AbortSignal }) =>
            new Promise((__, reject) => {
              signal.addEventListener("abort", () => {
                reasons.push(signal.reason);
                reject(signal.reason as Error);
              });
            }),
        ],
      ]),
      encode: () => ({ ok: true, value: { raw: "", payload: {} } }),
      post: async (message) => {
        posted.push(message);
        return { ok: true, value: undefined };
      },
      settle: () => ({ kind: "unmatched" }),
      fits: () => true,
      ended: () => false,
      emit: (event) => void events.push(event),
      clock: time.clock,
      scheduler: time.scheduler,
      handling,
    });
    const payload = { type: "Immediate" };
    void inbound.receive({ kind: "call", messageId: "a-1", action: "Reset", payload });
    inbound.abort(new Error(secret));
    await time.advance(30_000);
    expect(reasons).toEqual([new Error(secret)]);
    expect([posted, events]).toMatchObject([[], [{ type: "frame" }]]);
    expect(JSON.stringify(events)).not.toContain(secret);
  });
});
