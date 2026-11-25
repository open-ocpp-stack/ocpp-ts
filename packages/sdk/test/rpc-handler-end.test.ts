// What the end of its connection does to the messages a session is handling.
import { describe, expect, it } from "vite-plus/test";
import {
  createCsms,
  createStation,
  onCall,
  onEvent,
  onSend,
  rejectCall,
  send,
  submit,
} from "../src/index.js";
import type {
  Clock,
  HandlerLimits,
  InboundOutcome,
  Operation,
  Role,
  Scheduler,
  SessionEvent,
} from "../src/index.js";
import type { OfferInternals } from "../src/rpc/actions.js";
import { offerInternals } from "../src/rpc/endpoint.js";
import { createVirtualTime } from "../src/testing/index.js";
import { connectMemory, createMemoryLink } from "../src/transports/memory.js";
import { at, sides, stream, streamed } from "./handler-peer.js";
import type { Edition } from "./handler-peer.js";
import {
  deferred,
  eventTypes,
  peerOf,
  watchRejections,
  watchUncaught,
} from "./rpc-integration-pair.js";
import type { Deferred } from "./rpc-integration-pair.js";
import { offer16, offer201, offer21, openPeer, reported, untyped, unwrap } from "./session-peer.js";

watchRejections();

const offers = { "1.6": offer16, "2.0.1": offer201, "2.1": offer21 };
const roles = ["station", "csms"] as const;
const cause = new Error("cable cut");
const closed = { ok: false, error: { kind: "closed", cause } };
const request = { vendorId: "End" };
const accepted = { status: "Accepted" };
const action = "DataTransfer";
const incoming = (id = "a-1") => [2, id, action, request];
const sending = (id = "s-1") => [6, id, stream, streamed];

type Next = () => Promise<InboundOutcome>;
type Middleware = (context: { readonly signal: AbortSignal }, next: Next) => unknown;

interface Options {
  readonly clock?: Clock;
  readonly scheduler?: Scheduler;
  readonly middleware?: readonly Middleware[];
  readonly handlers?: HandlerLimits;
  /** Over a transport. */
  readonly offer?: OfferInternals;
}

/** How a session under test hears of its peer, and of the end. */
interface Wire {
  readonly session: object;
  /** What the session wrote. */
  readonly raws: string[];
  readonly give: (raw: string) => void;
  readonly end: (cause?: unknown) => void;
}

const wires = {
  "a transport": (version: Edition, role: Role, options: Options): Wire => {
    const raws: string[] = [];
    const write = async (raw: string) => void raws.push(raw);
    const { session, listener } = openPeer(version, role, write, options as never);
    return {
      session,
      raws,
      give: (raw) => listener.message(raw),
      end: (...given) => listener.closed(...given),
    };
  },
  "a memory link": (version: Edition, role: Role, options: Options): Wire =>
    reconnecting(version, role, options)(),
};
type WireName = keyof typeof wires;

/** Opens successive connections of the same two endpoints. */
function reconnecting(version: Edition, role: Role, options: Options): () => Wire {
  const own = { offers: [offers[version]], ...options } as never;
  const other = { offers: [offers[version]] } as never;
  const station = createStation(role === "station" ? own : other);
  const csms = createCsms(role === "csms" ? own : other);
  return () => {
    const raws: string[] = [];
    const link = createMemoryLink({
      intercept: ({ from, raw }) => {
        if (from !== role) return { kind: "deliver" };
        raws.push(raw);
        return { kind: "drop" };
      },
    });
    const sessions: Readonly<Record<Role, object>> = unwrap(connectMemory(station, csms, { link }));
    return {
      session: sessions[role],
      raws,
      give: (raw) => void link[peerOf[role]].write(raw),
      end: (...given) => link.disconnect(...given),
    };
  };
}

function handling(wire: Wire, time: ReturnType<typeof createVirtualTime>) {
  const { session, raws } = wire;
  const events: ReturnType<typeof reported>[] = [];
  const listen = (handler: (event: SessionEvent) => void): void => {
    for (const type of eventTypes) untyped(onEvent, session, type, handler);
  };
  listen((event) => void events.push(reported(event)));
  /** The handlers that run, in order. Each ends as the test says. */
  const runs: (Deferred & { readonly signal: AbortSignal })[] = [];
  const held = (_: never, { signal }: { readonly signal: AbortSignal }): Promise<unknown> => {
    const run = deferred();
    runs.push({ ...run, signal });
    return run.promise;
  };
  const handle = (
    handler: (request: never, context: { readonly signal: AbortSignal }) => unknown,
  ) => untyped(onCall, session, action, handler);
  return {
    time,
    runs,
    held,
    handle,
    handleSend: (handler: typeof held) => untyped(onSend, session, stream, handler),
    listen,
    written: () => raws.map((raw) => JSON.parse(raw) as unknown),
    /** What the session said, but that it received a message. */
    said: () => events.filter((event) => !("direction" in event && event.direction === "incoming")),
    receive: async (...frames: readonly unknown[]) => {
      for (const frame of frames) wire.give(JSON.stringify(frame));
      await time.advance(0);
    },
    /** Ends at once over a transport, which tells its listener itself. */
    end: wire.end,
    endNow: async (...given: readonly unknown[]) => {
      wire.end(...given);
      await time.advance(0);
    },
    submit: (options?: object) =>
      untyped(submit, session, action, request, options) as Operation<unknown>,
    send: () => untyped(send, session, stream, streamed) as Promise<unknown>,
  };
}

function open(name: WireName, version: Edition, role: Role, options: Options = {}) {
  const time = createVirtualTime({ start: new Date(at) });
  const { clock, scheduler } = time;
  return handling(wires[name](version, role, { clock, scheduler, ...options }), time);
}

const broken = (): void => {
  throw new Error("broken");
};
const pass: Middleware = (_, next) => next();
const wireNames = Object.keys(wires) as WireName[];
const places = wireNames.flatMap((name) => sides.map((side) => [name, ...side] as const));

describe.each(places)("over %s, on %s at a %s, a connection that ends", (name, version, role) => {
  it.each<[string, readonly Middleware[], number]>([
    ["a handler", [], 1],
    ["as many handlers as may run", [], 3],
    ["a handler inside middleware", [pass, pass], 1],
    ["as many handlers inside middleware as may run", [pass], 3],
  ])("aborts %s, and nothing comes of it", async (_, middleware, count) => {
    const x = open(name, version, role, { middleware, handlers: { maxInFlight: count } });
    x.handle(x.held);
    const ids = Array.from({ length: count }, (__, n) => `a-${n}`);
    await x.receive(...ids.map(incoming));
    expect([x.runs.length, x.time.pending]).toEqual([count, count]);
    expect(x.runs.map(({ signal }) => signal.aborted)).toEqual(ids.map(() => false));
    await x.endNow(cause);
    expect(x.runs.map(({ signal }): unknown => signal.reason)).toEqual(ids.map(() => cause));
    expect(x.time.pending).toBe(0);
    x.runs[0]!.resolve(accepted);
    x.runs[1]?.reject(new Error("late"));
    x.runs[2]?.resolve({ wrong: 1 });
    await x.time.advance(60_000);
    expect([x.written(), x.said()]).toEqual([[], []]);
  });

  it.each<[string, (signal: AbortSignal) => unknown]>([
    ["throws what its signal says", (signal) => Promise.reject(signal.reason as Error)],
    ["answers", () => accepted],
    ["rejects the CALL", () => rejectCall("SecurityError")],
    ["gives an invalid response", () => ({ wrong: 1 })],
  ])("ignores a handler that %s once it is aborted", async (_, after) => {
    const x = open(name, version, role);
    x.handle(
      (__, { signal }) =>
        new Promise((resolve) => {
          signal.addEventListener("abort", () => resolve(after(signal)));
        }),
    );
    await x.receive(incoming());
    await x.endNow(cause);
    await x.time.advance(60_000);
    expect([x.written(), x.said(), x.time.pending]).toEqual([[], [], 0]);
  });

  it.each<[string, Middleware]>([
    ["throws", () => Promise.reject(new Error("middleware"))],
    ["answers", () => ({ kind: "response", payload: accepted })],
    ["rejects the CALL", () => rejectCall("SecurityError")],
    ["gives what no outcome is", () => 1],
    ["runs its handler", (__, next) => next()],
    [
      "runs its handler, then throws",
      async (__, next) => {
        await next();
        throw new Error("middleware");
      },
    ],
  ])("ignores a middleware that %s after it", async (_, after) => {
    const gate = deferred();
    const ran: boolean[] = [];
    const x = open(name, version, role, {
      middleware: [
        async (context, next) => {
          await gate.promise;
          ran.push(context.signal.aborted);
          return after(context, next);
        },
      ],
    });
    x.handle(x.held);
    await x.receive(incoming());
    await x.endNow(cause);
    gate.resolve(undefined);
    await x.time.advance(60_000);
    expect([ran, x.runs]).toEqual([[true], []]);
    expect([x.written(), x.said(), x.time.pending]).toEqual([[], [], 0]);
  });

  it("ignores a middleware whose handler answers after it", async () => {
    const seen: unknown[] = [];
    const x = open(name, version, role, {
      middleware: [
        async (_, next) => {
          const outcome = await next();
          seen.push(outcome);
          return { kind: "response", payload: accepted };
        },
      ],
    });
    x.handle(x.held);
    await x.receive(incoming());
    await x.endNow(cause);
    x.runs[0]!.resolve(accepted);
    await x.time.advance(60_000);
    expect(seen).toMatchObject([{ kind: "rejection", code: "InternalError" }]);
    expect([x.written(), x.said(), x.time.pending]).toEqual([[], [], 0]);
  });

  it("gives an AbortError when it has no cause", async () => {
    const x = open(name, version, role);
    x.handle(x.held);
    await x.receive(incoming());
    await x.endNow();
    const reason = x.runs[0]!.signal.reason as DOMException;
    expect([reason instanceof DOMException, reason.name]).toEqual([true, "AbortError"]);
  });

  it("aborts once, for its first cause", async () => {
    const x = open(name, version, role);
    x.handle(x.held);
    await x.receive(incoming());
    let aborts = 0;
    const { signal } = x.runs[0]!;
    signal.addEventListener("abort", () => {
      aborts += 1;
      x.end("from a listener");
    });
    await x.endNow(cause);
    await x.endNow("again");
    await x.endNow();
    expect([aborts, signal.reason]).toEqual([1, cause]);
  });

  it("leaves alone the signal of a message that was answered", async () => {
    const x = open(name, version, role);
    x.handle(x.held);
    await x.receive(incoming());
    x.runs[0]!.resolve(accepted);
    await x.time.advance(0);
    await x.endNow(cause);
    expect(x.runs[0]!.signal.aborted).toBe(false);
    expect(x.written()).toEqual([[3, "a-1", accepted]]);
  });

  it("sends nothing of what a listener of a signal asks for", async () => {
    const x = open(name, version, role);
    x.handle(x.held);
    await x.receive(incoming());
    const operations: Operation<unknown>[] = [];
    const sends: Promise<unknown>[] = [];
    x.runs[0]!.signal.addEventListener("abort", () => {
      operations.push(x.submit());
      if (version === "2.1" && role === "station") sends.push(x.send());
    });
    await x.endNow(cause);
    expect(operations.map(({ state }) => state)).toEqual(["failed"]);
    expect(await operations[0]!.outcome).toEqual(closed);
    for (const sent of await Promise.all(sends)) expect(sent).toEqual(closed);
    await x.time.advance(60_000);
    expect([x.written(), x.said(), x.time.pending]).toEqual([[], [], 0]);
  });
});

describe.each(wireNames)("over %s, the SENDs of a connection that ends", (name) => {
  it.each([
    ["with a handler", []],
    ["inside middleware", [pass]],
  ])("are aborted, %s", async (_, middleware) => {
    const x = open(name, "2.1", "csms", { middleware });
    x.handleSend(x.held);
    await x.receive(sending("s-1"), sending("s-2"));
    await x.endNow(cause);
    expect(x.runs.map(({ signal }): unknown => signal.reason)).toEqual([cause, cause]);
    x.runs[0]!.resolve(undefined);
    x.runs[1]!.reject(new Error("late"));
    await x.time.advance(60_000);
    expect([x.written(), x.said(), x.time.pending]).toEqual([[], [], 0]);
  });
});

describe.each(wireNames)("over %s, a listener of a signal that throws", (name) => {
  const uncaught = watchUncaught();

  it.each(roles)("keeps no other message of a %s from being aborted", async (role) => {
    const x = open(name, "2.1", role);
    x.handle(x.held);
    await x.receive(incoming("a-1"), incoming("a-2"), incoming("a-3"));
    for (const { signal } of x.runs) {
      signal.addEventListener("abort", () => {
        throw new Error("listener");
      });
    }
    await x.endNow(cause);
    expect(x.runs.map(({ signal }): unknown => signal.reason)).toEqual([cause, cause, cause]);
    expect([x.written(), x.said(), x.time.pending]).toEqual([[], [], 0]);
    expect(await uncaught()).toEqual(["listener", "listener", "listener"]);
  });
});

describe.each(sides)("a connection that ends on %s at a %s", (version, role) => {
  /** Ends while its session is told of the first event of this type. */
  function ending(type: SessionEvent["type"], options: Options = {}) {
    const x = open("a transport", version, role, options);
    x.listen((event) => event.type === type && x.end(cause));
    return x;
  }

  it.each<[string, unknown, readonly Middleware[]]>([
    ["of a CALL that has a handler", incoming(), []],
    ["of a CALL that has a handler inside middleware", incoming(), [pass]],
    ["of a CALL that is not implemented", [2, "a-1", "Nothing", {}], []],
    ["of a CALL whose payload is invalid", [2, "a-1", action, {}], []],
    ["of a CALL whose payload is null", [2, "a-1", action, null], []],
  ])("from the `frame` event %s says nothing more", async (_, frame, middleware) => {
    const x = ending("frame", { middleware });
    x.handle(x.held);
    await x.receive(frame);
    await x.time.advance(60_000);
    expect([x.runs, x.written(), x.said(), x.time.pending]).toEqual([[], [], [], 0]);
  });

  it("from the `frame` event of a CALL that is not supported says nothing more", async () => {
    const x = ending("frame");
    await x.receive(incoming());
    expect([x.written(), x.said(), x.time.pending]).toEqual([[], [], 0]);
  });

  it.each<[string, unknown]>([
    ["is owed an error", [2, "a-1"]],
    ["is a CALL whose payload is an array", [2, "a-1", action, []]],
    ["is a CALL of no action whose payload is an array", [2, "a-1", "Nothing", []]],
  ])("from the `refused-frame` event of what %s says nothing more", async (_, frame) => {
    const answered = open("a transport", version, role);
    await answered.receive(frame);
    expect(answered.written()).toHaveLength(1);
    const x = ending("refused-frame");
    await x.receive(frame);
    expect(x.said().map(({ type }) => type)).toEqual(["refused-frame"]);
    expect([x.written(), x.time.pending]).toEqual([[], 0]);
  });

  it.each<[string, unknown, SessionEvent["type"][]]>([
    ["is refused", [2, "a-1", action, {}], ["invalid-payload"]],
    ["is an array", [2, "a-1", action, []], ["refused-frame", "invalid-payload"]],
  ])(
    "from the `invalid-payload` event of one that %s says nothing more",
    async (_, frame, types) => {
      const x = ending("invalid-payload");
      await x.receive(frame);
      expect(x.said().map(({ type }) => type)).toEqual(types);
      expect([x.written(), x.time.pending]).toEqual([[], 0]);
    },
  );

  it.each([
    ["overload", 0],
    ["handler-error", 1000],
  ] as const)("from its `%s` event says nothing more", async (type, deadlineMs) => {
    const x = ending(type, { handlers: { maxInFlight: 1, ...(deadlineMs && { deadlineMs }) } });
    x.handle(x.held);
    await x.receive(incoming("a-1"));
    if (type === "overload") await x.receive(incoming("a-2"));
    await x.time.advance(1000);
    expect(x.said().map((event) => event.type)).toEqual([type]);
    expect(x.runs[0]!.signal.reason).toEqual(
      type === "overload" ? cause : expect.objectContaining({ name: "TimeoutError" }),
    );
    expect([x.written(), x.time.pending]).toEqual([[], 0]);
  });

  it("from a listener of a signal at its deadline says nothing", async () => {
    const x = open("a transport", version, role, { handlers: { deadlineMs: 1000 } });
    x.handle(x.held);
    await x.receive(incoming("a-1"));
    x.runs[0]!.signal.addEventListener("abort", () => x.end(cause));
    await x.receive(incoming("a-2"));
    await x.time.advance(1000);
    expect(x.runs.map(({ signal }): unknown => signal.reason)).toEqual([
      expect.objectContaining({ name: "TimeoutError" }),
      cause,
    ]);
    expect([x.written(), x.said(), x.time.pending]).toEqual([[], [], 0]);
  });

  it.each(["exception", "response"])("from the `handler-error` of its %s: nothing", async (how) => {
    const x = ending("handler-error");
    x.handle(() => {
      if (how === "exception") throw new Error("handler");
      return { wrong: 1 };
    });
    await x.receive(incoming());
    expect(x.said()).toMatchObject([{ type: "handler-error", reason: how }]);
    expect([x.written(), x.time.pending]).toEqual([[], 0]);
  });

  it("from the handler of a CALL writes none of its answers", async () => {
    const x = open("a transport", version, role);
    x.handle(() => {
      x.end(cause);
      return accepted;
    });
    await x.receive(incoming());
    expect([x.written(), x.said(), x.time.pending]).toEqual([[], [], 0]);
  });

  it.each<[string, Pick<Scheduler, "schedule">, object]>([
    ["a timer that cannot be canceled", { schedule: () => broken }, {}],
    [
      "a signal that cannot be left",
      { schedule: () => () => {} },
      { signal: { aborted: false, addEventListener() {}, removeEventListener: broken } },
    ],
  ])("aborts its messages despite %s", async (_, scheduler, options) => {
    const x = open("a transport", version, role, { scheduler });
    x.handle(x.held);
    const operations = [x.submit(options), x.submit(options)];
    await x.receive(incoming("a-1"), incoming("a-2"));
    await x.endNow(cause);
    expect(operations.map(({ state }) => state)).toEqual(["outcome-unknown", "failed"]);
    expect(x.runs.map(({ signal }): unknown => signal.reason)).toEqual([cause, cause]);
  });

  it.each<[string, () => unknown]>([
    ["throws", broken],
    ["refuses it", () => ({ ok: false, error: { code: "TypeConstraintViolation" } })],
    ["accepts it", () => ({ ok: true, value: {} })],
  ])("while a CALL is checked says nothing of it (%s)", async (_, checked) => {
    const validate = () => {
      x.end(cause);
      return checked();
    };
    const x = open("a transport", version, role, {
      offer: { ...offerInternals(offers[version]), validator: { validate } } as never,
    });
    x.handle(x.held);
    await x.receive(incoming());
    expect([x.runs, x.written(), x.said(), x.time.pending]).toEqual([[], [], [], 0]);
  });

  it("keeps its first cause when a canceled timer ends it again", async () => {
    let canceled: () => void = () => {};
    const x = open("a transport", version, role, {
      scheduler: { schedule: () => () => canceled() },
    });
    x.handle(x.held);
    x.submit();
    await x.receive(incoming());
    canceled = () => x.end("again");
    await x.endNow(cause);
    expect(x.runs[0]!.signal.reason).toBe(cause);
  });

  it("brings no message while its timers are canceled", async () => {
    let told: () => void = () => {};
    const x = open("a transport", version, role, {
      scheduler: { schedule: () => () => told() },
    });
    x.handle(x.held);
    const operation = x.submit();
    told = () => void x.receive(incoming("a-1"));
    await x.endNow(cause);
    expect(operation.state).toBe("outcome-unknown");
    expect(x.runs).toEqual([]);
    expect(x.written()).toHaveLength(1);
  });

  it.each<[string, () => unknown, readonly Middleware[], readonly string[]]>([
    ["that is written", () => accepted, [], []],
    ["that a promise gives", () => Promise.resolve(accepted), [], []],
    ["that went through middleware", () => accepted, [pass], []],
    ["that is a rejection", () => rejectCall("SecurityError"), [], []],
    ["that is refused", () => ({ wrong: 1 }), [], ["handler-error"]],
  ])(
    "as the deadline of an answer %s is canceled writes nothing",
    async (_, answer, middleware, types) => {
      const x = open("a transport", version, role, {
        middleware,
        scheduler: { schedule: () => () => x.end(cause) },
      });
      x.handle(answer);
      await x.receive(incoming());
      await x.time.advance(0);
      expect(x.said().map(({ type }) => type)).toEqual(types);
      expect(x.written()).toEqual([]);
    },
  );

  it("lets no deadline elapse while its timers are canceled", async () => {
    const tasks: (() => void)[] = [];
    let canceled: () => void = () => {};
    const x = open("a transport", version, role, {
      scheduler: {
        schedule(_, task) {
          tasks.push(task);
          return () => canceled();
        },
      },
    });
    x.handle(x.held);
    await x.receive(incoming());
    const [elapse] = tasks;
    const operation = x.submit();
    await x.time.advance(0);
    canceled = () => elapse!();
    await x.endNow(cause);
    expect(operation.state).toBe("outcome-unknown");
    expect(x.runs.map(({ signal }) => signal.aborted)).toEqual([true]);
    // The CALL that it sent before, and no more.
    expect(x.said()).toMatchObject([{ type: "frame", direction: "outgoing" }]);
    expect(x.written()).toMatchObject([[2, operation.messageId, action, request]]);
  });

  it("is followed by one that serves the same ids", async () => {
    const time = createVirtualTime({ start: new Date(at) });
    const { clock, scheduler } = time;
    const limits = { maxInFlight: 2 };
    const connect = reconnecting(version, role, { clock, scheduler, handlers: limits });
    const ids = ["a-1", "a-2"];
    const first = handling(connect(), time);
    first.handle(first.held);
    await first.receive(...ids.map(incoming));
    await first.endNow(cause);
    const next = handling(connect(), time);
    next.handle(next.held);
    await next.receive(...ids.map(incoming));
    expect(next.runs.map(({ signal }) => signal.aborted)).toEqual([false, false]);
    // What the handlers of the first one give goes nowhere.
    for (const { resolve } of [...first.runs, ...next.runs]) resolve(accepted);
    await time.advance(60_000);
    expect(next.written()).toEqual(ids.map((id) => [3, id, accepted]));
    expect([first.written(), first.said()]).toEqual([[], []]);
    expect(next.said().map(({ type }) => type)).toEqual(["frame", "frame"]);
    expect(time.pending).toBe(0);
  });
});

it.each<[string, unknown, SessionEvent["type"], readonly SessionEvent["type"][]]>([
  ["has a handler", sending(), "frame", []],
  ["is invalid", [6, "s-1", stream, {}], "frame", []],
  ["is an array", [6, "s-1", stream, []], "refused-frame", ["refused-frame"]],
])(
  "a SEND that %s, whose event ends the connection, is given up",
  async (_, frame, type, types) => {
    const x = open("a transport", "2.1", "csms");
    x.handleSend(x.held);
    x.listen((event) => event.type === type && x.end(cause));
    await x.receive(frame);
    expect(x.said().map((event) => event.type)).toEqual(types);
    expect([x.runs, x.written(), x.time.pending]).toEqual([[], [], 0]);
  },
);

describe.each(roles)(
  "a %s whose link ends from a `frame` event, which it hears of later",
  (role) => {
    it("aborts the handler that started meanwhile", async () => {
      const x = open("a memory link", "2.1", role);
      x.handle(x.held);
      x.listen(({ type }) => type === "frame" && x.end(cause));
      await x.receive(incoming());
      expect(x.runs.map(({ signal }): unknown => signal.reason)).toEqual([cause]);
      expect([x.written(), x.said(), x.time.pending]).toEqual([[], [], 0]);
    });

    it("had handed over the reply of a CALL that it refuses", async () => {
      const x = open("a memory link", "2.1", role);
      x.listen(({ type }) => type === "frame" && x.end(cause));
      await x.receive(incoming());
      expect(x.said()).toEqual([{ type: "write-failure", messageType: 4, messageId: "a-1" }]);
      expect([x.written(), x.time.pending]).toEqual([[], 0]);
    });
  },
);
