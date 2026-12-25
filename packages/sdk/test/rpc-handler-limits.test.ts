import { describe, expect, it } from "vite-plus/test";
import {
  connectMemory,
  createCsms,
  createStation,
  onCall,
  onEvent,
  callError,
} from "../src/index.js";
import type {
  Clock,
  HandlerContext,
  HandlerLimits,
  InboundOutcome,
  Role,
  Scheduler,
} from "../src/index.js";
import { endpointInternals, offerInternals } from "../src/rpc/endpoint.js";
import { createInbound } from "../src/rpc/inbound.js";
import { createVirtualTime } from "../src/testing/index.js";
import { createMemoryLink } from "../src/transports/memory.js";
import { at, error, fault, openHandlers, sides, stream, streamed } from "./handler-peer.js";
import { deferred, watchRejections } from "./rpc-integration-pair.js";
import type { Deferred } from "./rpc-integration-pair.js";
import { handling, offer16, offer21, untyped, unwrap } from "./session-peer.js";

watchRejections();

const pass = (_: never, next: () => Promise<InboundOutcome>) => next();
const none: HandlerLimits = { deadlineMs: null };
const send = (id = "a-1") => [6, id, stream, streamed] as const;
const overload = (
  messageType: 2 | 6,
  action: string,
  messageId = "a-1",
  bound: "in-flight" | "overdue" = "in-flight",
) => ({ type: "overload", messageType, messageId, action, bound }) as const;

/** A peer whose handler runs until it is told to end. */
function held(...options: Parameters<typeof openHandlers>) {
  const opened = openHandlers(...options);
  const runs: (Deferred & { readonly context: HandlerContext })[] = [];
  const handler = (_: never, context: HandlerContext) => {
    const run = deferred();
    runs.push({ ...run, context });
    return run.promise;
  };
  opened.handle(handler);
  return { ...opened, runs, handler };
}

describe.each(sides)("the deadline of a handler on %s at a %s", (version, role) => {
  it("answers once, frees the id and aborts the signal", async () => {
    const { receive, frame, time, written, faults, runs, action, response } = held(version, role);
    await receive(frame());
    const { signal } = runs[0]!.context;
    await time.advance(29_999);
    expect([written(), signal.aborted]).toEqual([[], false]);
    await time.advance(1);
    expect(written()).toEqual([error("InternalError")]);
    expect(signal.reason).toMatchObject({ name: "TimeoutError" });
    await receive(frame());
    expect(runs).toHaveLength(2);
    runs[1]!.resolve(response);
    await time.advance(60_000);
    expect(written().slice(1)).toEqual([[3, "a-1", response]]);
    expect(faults).toEqual([fault("deadline", action)]);
    expect(runs[1]!.context.signal.aborted).toBe(false);
    expect(time.pending).toBe(0);
  });

  it.each<[string, (run: Deferred, response: object) => void]>([
    ["a late response", (run, response) => run.resolve(response)],
    ["a late invalid response", (run) => run.resolve([])],
    ["a late call error of the CALL", (run) => run.resolve(callError("SecurityError"))],
    ["a late error", (run) => run.reject(new Error("late"))],
  ])("makes nothing of %s, even while the id is in use again", async (_, end) => {
    const { receive, frame, time, written, faults, runs, action, response } = held(version, role);
    await receive(frame());
    await time.advance(30_000);
    await receive(frame());
    end(runs[0]!, response);
    await time.advance(0);
    expect(written()).toHaveLength(1);
    await receive([2, "a-1", "Nothing", {}]);
    expect(written().slice(1)).toEqual([error("GenericError")]);
    runs[1]!.resolve(response);
    await time.advance(0);
    expect(written().slice(2)).toEqual([[3, "a-1", response]]);
    expect(faults).toEqual([fault("deadline", action)]);
  });

  it.each([null, Infinity])("is none when it is %s", async (deadlineMs) => {
    const { receive, frame, time, written, runs, response } = held(version, role, {
      handlers: { deadlineMs },
    });
    await receive(frame());
    expect(time.pending).toBe(0);
    await time.advance(1e9);
    runs[0]!.resolve(response);
    await time.advance(0);
    expect(written()).toEqual([[3, "a-1", response]]);
  });

  it("frees its slot before its reply is written", async () => {
    const opened = held(version, role, {
      handlers: { maxInFlight: 1, deadlineMs: 5 },
      wrote: () => {
        if (opened.raws.length === 1) opened.give(opened.frame());
      },
    });
    await opened.receive(opened.frame());
    await opened.time.advance(5);
    expect([opened.written(), opened.runs.length]).toEqual([[error("InternalError")], 2]);
  });
});

it("a SEND past its deadline is reported, and not answered", async () => {
  const { handleSend, handler, receive, time, raws, faults, runs } = held("2.1", "csms");
  handleSend(handler);
  await receive(send());
  await time.advance(30_000);
  expect(runs[0]!.context.signal.aborted).toBe(true);
  expect([raws, faults]).toEqual([[], [fault("deadline", stream)]]);
});

describe.each(sides)("the bound of the handlers on %s at a %s", (version, role) => {
  it.each<[string, number, HandlerLimits]>([
    ["by default", 16, {}],
    ["as configured", 3, { maxInFlight: 3 }],
  ])("refuses the CALL that is one too many, %s", async (_, maxInFlight, handlers) => {
    const { receive, frame, time, written, faults, runs, action, response } = held(version, role, {
      handlers,
    });
    for (let n = 0; n <= maxInFlight; n++) await receive(frame(`c-${n}`));
    expect(runs).toHaveLength(maxInFlight);
    const last = `c-${maxInFlight}`;
    expect(written()).toEqual([error("GenericError", last)]);
    expect(faults).toEqual([overload(2, action, last)]);
    runs[0]!.resolve(response);
    await time.advance(0);
    await receive(frame(last));
    expect(runs).toHaveLength(maxInFlight + 1);
    expect(written().slice(1)).toEqual([[3, "c-0", response]]);
  });

  it("frees a slot before the reply, which the peer may answer at once", async () => {
    const opened = held(version, role, {
      handlers: { maxInFlight: 1 },
      wrote: () => {
        if (opened.raws.length === 1) opened.give(opened.frame("a-2"));
      },
    });
    await opened.receive(opened.frame());
    opened.runs[0]!.resolve(opened.response);
    await opened.time.advance(0);
    expect([opened.runs.length, opened.faults]).toEqual([2, []]);
  });

  it("counts no message that does not reach its handler", async () => {
    const { receive, frame, runs, faults, action, written } = held(version, role, {
      handlers: { maxInFlight: 2 },
    });
    await receive(frame());
    const idle = [
      frame(),
      [2, "b-1", "Nothing", {}],
      [2, "b-2", action, { wrong: 1 }],
      [2, "b-3", action, []],
      [2, "b-4", role === "csms" ? "Reset" : "Heartbeat", {}],
      [2, "b-5", "DataTransfer", { vendorId: "Example" }],
    ];
    for (const message of idle) await receive(message);
    await receive(frame("a-2"));
    expect(runs).toHaveLength(2);
    // Nor does the bound refuse one.
    for (const message of idle) await receive(message);
    expect(faults.some(({ type }) => type === "overload")).toBe(false);
    expect(written().at(-1)).toEqual(error("NotSupported", "b-5"));
  });
});

it("SENDs and CALLs share the bound, and no id", async () => {
  const { handleSend, handler, receive, frame, time, written, faults, runs } = held("2.1", "csms", {
    handlers: { maxInFlight: 2 },
  });
  handleSend(handler);
  await receive(send());
  await receive(frame());
  await receive(send("a-2"));
  await receive(frame("a-3"));
  expect(runs).toHaveLength(2);
  expect(written()).toEqual([error("GenericError", "a-3")]);
  expect(faults).toEqual([overload(6, stream, "a-2"), overload(2, "Heartbeat", "a-3")]);
  runs[0]!.resolve(undefined);
  await time.advance(0);
  // The end of the SEND has not freed the id of the CALL.
  await receive([2, "a-1", "Nothing", {}]);
  expect(written().slice(1)).toEqual([error("GenericError")]);
});

describe.each(sides)("the bound of the overdue handlers on %s at a %s", (version, role) => {
  it.each<[string, number, number, HandlerLimits]>([
    ["by default", 16, 64, {}],
    ["as configured", 1, 2, { maxInFlight: 1, maxOverdue: 2 }],
  ])(
    "refuses the CALL that is one too many, %s, until one ends",
    async (_, maxInFlight, maxOverdue, handlers) => {
      const { receive, frame, time, written, faults, runs, action, response } = held(
        version,
        role,
        { handlers },
      );
      const overloads = () => faults.filter(({ type }) => type === "overload");
      let n = 0;
      // Up to one below the bound, then one more is still admitted.
      while (n < maxOverdue - 1) {
        const batch = Math.min(maxInFlight, maxOverdue - 1 - n);
        for (let k = 0; k < batch; k++) await receive(frame(`c-${n++}`));
        await time.advance(30_000);
      }
      await receive(frame(`c-${n++}`));
      expect(runs).toHaveLength(maxOverdue);
      await time.advance(30_000);
      expect(written()).toHaveLength(maxOverdue);
      const last = `c-${n}`;
      await receive(frame(last));
      expect(runs).toHaveLength(maxOverdue);
      expect(written().at(-1)).toEqual(error("GenericError", last));
      expect(overloads()).toEqual([overload(2, action, last, "overdue")]);
      // A late end frees its place, and says nothing.
      runs[0]!.resolve(response);
      await time.advance(0);
      await receive(frame(last));
      expect(runs).toHaveLength(maxOverdue + 1);
      expect(written()).toHaveLength(maxOverdue + 1);
      expect(overloads()).toHaveLength(1);
    },
  );
});

it("a SEND is dropped for the bound of the overdue handlers", async () => {
  const { handleSend, handler, receive, time, raws, faults, runs } = held("2.1", "csms", {
    handlers: { maxInFlight: 1, maxOverdue: 1 },
  });
  handleSend(handler);
  await receive(send());
  await time.advance(30_000);
  await receive(send("a-2"));
  expect(runs).toHaveLength(1);
  expect(faults).toEqual([fault("deadline", stream), overload(6, stream, "a-2", "overdue")]);
  runs[0]!.reject(new Error("late"));
  await time.advance(0);
  await receive(send("a-3"));
  expect(runs).toHaveLength(2);
  expect([raws, faults.length]).toEqual([[], 2]);
});

it("a middleware held past the deadline counts as overdue until it ends", async () => {
  const blocked = deferred();
  let ran = 0;
  const { receive, frame, time, written, faults, runs } = held("2.1", "csms", {
    handlers: { maxInFlight: 1, maxOverdue: 1 },
    middleware: [
      async (_: never, next) => {
        ran += 1;
        if (ran === 1) await blocked.promise;
        return next();
      },
    ],
  });
  await receive(frame());
  await time.advance(30_000);
  expect([written(), runs.length]).toEqual([[error("InternalError")], 0]);
  await receive(frame("a-2"));
  expect(ran).toBe(1);
  expect(written().at(-1)).toEqual(error("GenericError", "a-2"));
  expect(faults.at(-1)).toEqual(overload(2, "Heartbeat", "a-2", "overdue"));
  blocked.reject(new Error("late"));
  await time.advance(0);
  await receive(frame("a-3"));
  expect([ran, runs.length]).toEqual([2, 1]);
});

describe("a faulty scheduler", () => {
  /** Of the handlers. The other timers are those of the writes. */
  const deadlineMs = 30_000;
  const fails: Scheduler = {
    schedule: (delayMs) => {
      if (delayMs === deadlineMs) throw new Error("scheduler failure");
      return () => {};
    },
  };

  it("that throws has the message refused", async () => {
    const { handleSend, handler, receive, frame, written, faults, runs } = held("2.1", "csms", {
      scheduler: fails,
    });
    handleSend(handler);
    await receive(frame());
    await receive(send());
    await receive(frame());
    expect([written(), runs]).toEqual([[error("InternalError"), error("InternalError")], []]);
    expect(faults).toEqual([1, 2, 3].map(() => ({ type: "receive-error" })));
  });

  it("that throws for the writes too reports that nothing is handed over", async () => {
    const { handleSend, handler, receive, frame, written, faults, runs } = held("2.1", "csms", {
      scheduler: {
        schedule: () => {
          throw new Error("scheduler failure");
        },
      },
    });
    handleSend(handler);
    await receive(frame());
    await receive(send("a-2"));
    expect([written(), runs]).toEqual([[], []]);
    expect(faults).toEqual([
      { type: "receive-error" },
      { type: "write-failure", messageType: 4, messageId: "a-1" },
      { type: "receive-error" },
    ]);
  });

  it("that cannot cancel, or runs its task again, changes nothing", async () => {
    const tasks: (() => void)[] = [];
    const scheduler: Scheduler = {
      schedule: (delayMs, task) => {
        if (delayMs === deadlineMs) tasks.push(task);
        return () => {
          throw new Error("cancel failure");
        };
      },
    };
    const { receive, frame, time, written, faults, runs, response, action } = held(
      "1.6",
      "station",
      { scheduler },
    );
    await receive(frame());
    runs[0]!.resolve(response);
    await time.advance(0);
    tasks[0]!();
    await receive(frame("a-2"));
    tasks[1]!();
    tasks[1]!();
    await time.advance(0);
    expect(written()).toEqual([[3, "a-1", response], error("InternalError", "a-2")]);
    expect(faults).toEqual([fault("deadline", action, "a-2")]);
  });

  it.each(sides)("that delivers the id again runs one handler, %s at a %s", async (...side) => {
    let deliveries = 0;
    const opened = held(...side, {
      scheduler: {
        schedule: (delayMs) => {
          if (delayMs === deadlineMs && deliveries++ === 0) opened.give([2, "a-1", "Nothing", {}]);
          return () => {};
        },
      },
    });
    const { receive, frame, time, written, faults, runs, response } = opened;
    await receive(frame());
    expect([written(), runs.length, deliveries]).toEqual([[error("GenericError")], 1, 1]);
    runs[0]!.resolve(response);
    await time.advance(0);
    expect(written().slice(1)).toEqual([[3, "a-1", response]]);
    expect(faults).toEqual([]);
  });
});

/** A port that calls `run` once the message is admitted, and before its handler runs. */
function admissionPorts(port: "clock" | "scheduler", run: () => void) {
  let admitted = false;
  const scheduler: Scheduler = {
    schedule: () => {
      admitted = true;
      if (port === "scheduler") run();
      return () => {};
    },
  };
  const clock: Clock = {
    now: () => 0,
    date: () => {
      if (port === "clock" && admitted) run();
      return new Date(at);
    },
  };
  return { clock, scheduler };
}

describe.each(["clock", "scheduler"] as const)("a handler that the %s removes", (port) => {
  it.each(sides)("leaves its CALL NotSupported on %s at a %s", async (version, role) => {
    const opened = openHandlers(
      version,
      role,
      admissionPorts(port, () => remove()),
    );
    const { receive, frame, handle, written, faults, response } = opened;
    let handled = 0;
    const remove = handle(() => {
      handled += 1;
      return response;
    });
    await receive(frame());
    expect([written(), faults, handled]).toEqual([[error("NotSupported")], [], 0]);
  });

  it("leaves its SEND unanswered", async () => {
    const opened = openHandlers(
      "2.1",
      "csms",
      admissionPorts(port, () => remove()),
    );
    const { receive, handleSend, raws, faults } = opened;
    let handled = 0;
    const remove = handleSend(() => void handled++) as () => void;
    await receive(send());
    expect([raws, faults, handled]).toEqual([[], [], 0]);
  });
});

describe.each(sides)("a response on %s at a %s that the deadline interrupts", (version, role) => {
  it.each([
    ["without middleware, and is invalid", [], false],
    ["without middleware", [], true],
    ["with middleware, and is invalid", [pass], false],
    ["with middleware", [pass], true],
  ] as const)("is reported once, as the deadline, %s", async (_, middleware, valid) => {
    const tasks: (() => void)[] = [];
    const { receive, frame, handle, written, faults, action, response } = openHandlers(
      version,
      role,
      {
        middleware,
        scheduler: {
          schedule: (_, task) => {
            tasks.push(task);
            return () => {};
          },
        },
      },
    );
    handle(() => ({
      get [Object.keys(response)[0]!]() {
        tasks[0]!();
        return valid ? Object.values(response)[0] : 1;
      },
    }));
    await receive(frame());
    expect(written()).toEqual([error("InternalError")]);
    expect(faults).toEqual([fault("deadline", action)]);
  });
});

describe("abort", () => {
  /** `onDate` runs when the message is dated, before its handler. */
  function open(onDate: (abort: (cause?: unknown) => void) => void = () => {}) {
    const time = createVirtualTime();
    const events: string[] = [];
    const posted: unknown[] = [];
    const runs: (Deferred & { readonly signal: AbortSignal })[] = [];
    const inbound: ReturnType<typeof createInbound> = createInbound({
      scope: {
        version: "2.1",
        binding: "json",
        role: "station",
        offer: offerInternals(offer21) as never,
      },
      handlers: new Map([
        [
          "Reset",
          (_: unknown, { signal }: { readonly signal: AbortSignal }) => {
            const run = deferred();
            runs.push({ ...run, signal });
            return run.promise;
          },
        ],
      ]),
      encode: (message) => {
        const { payload } = message as { readonly payload: unknown };
        return { ok: true, value: { raw: "", payload: JSON.parse(JSON.stringify(payload)) } };
      },
      post: async (message) => {
        posted.push(message);
        return { ok: true, value: undefined };
      },
      settle: () => ({ kind: "unmatched" }),
      fits: () => true,
      ended: () => false,
      emit: ({ type }) => void events.push(type),
      clock: {
        now: () => 0,
        date: () => {
          onDate(inbound.abort);
          return new Date(0);
        },
      },
      scheduler: time.scheduler,
      handling,
    });
    const give = (messageId: string) =>
      inbound.receive({ kind: "call", messageId, action: "Reset", payload: { type: "Immediate" } });
    return { time, events, posted, runs, give, abort: inbound.abort };
  }

  it("ends the messages in flight without a word, and handles none afterwards", async () => {
    const { time, events, posted, runs, give, abort } = open();
    for (const id of ["a-1", "a-2", "a-3"]) void give(id);
    abort("gone");
    void give("a-4");
    runs[0]!.resolve({ status: "Accepted" });
    runs[1]!.reject(new Error("late"));
    runs[2]!.resolve([]);
    await time.advance(5000);
    expect(runs.map(({ signal }): unknown => signal.reason)).toEqual(["gone", "gone", "gone"]);
    expect([posted, time.pending]).toEqual([[], 0]);
    expect(events).toEqual(["frame", "frame", "frame", "frame"]);
  });

  it("by the clock that dates a message leaves it without a handler", async () => {
    const { time, events, posted, runs, give } = open((abort) => abort());
    void give("a-1");
    await time.advance(0);
    expect([runs, posted, events]).toEqual([[], [], ["frame"]]);
  });

  it.each(["Accepted", "invalid"])("while a response is read: nothing (%s)", async (status) => {
    const { time, events, posted, runs, give, abort } = open();
    void give("a-1");
    let reads = 0;
    runs[0]!.resolve({
      get status() {
        reads += 1;
        abort();
        return status;
      },
    });
    await time.advance(0);
    expect([reads, posted, events]).toEqual([1, [], ["frame"]]);
  });
});

describe.each(["station", "csms"] as const)("the limits of a %s", (role: Role) => {
  const create = (options: object) =>
    untyped(role === "station" ? createStation : createCsms, { offers: [offer16], ...options });
  const internals = (options: object) => endpointInternals(create(options) as object, role);

  it.each<[unknown, unknown]>([
    [{}, { maxInFlight: 16, deadlineMs: 30_000 }],
    [{ handlers: undefined }, { maxInFlight: 16, deadlineMs: 30_000 }],
    [
      { handlers: { maxInFlight: undefined, maxOverdue: undefined, deadlineMs: undefined } },
      { maxInFlight: 16, deadlineMs: 30_000 },
    ],
    [
      { handlers: { maxInFlight: 1, maxOverdue: 1, deadlineMs: 0.5 } },
      { maxInFlight: 1, maxOverdue: 1, deadlineMs: 0.5 },
    ],
    [
      { handlers: { maxOrphanedPerIdentity: 2, maxOrphaned: 3 } },
      { maxInFlight: 16, maxOrphanedPerIdentity: 2, maxOrphaned: 3, deadlineMs: 30_000 },
    ],
    [{ handlers: { deadlineMs: null } }, { maxInFlight: 16, deadlineMs: null }],
    [{ handlers: { deadlineMs: Infinity } }, { maxInFlight: 16, deadlineMs: Infinity }],
  ])("are %o", (options, expected) => {
    const { handlers } = internals(options as object);
    const orphaned = { maxOrphanedPerIdentity: 64, maxOrphaned: 4096 };
    expect(handlers).toEqual({ maxOverdue: 64, ...orphaned, ...(expected as object) });
    expect(Object.isFrozen(handlers)).toBe(true);
  });

  it.each([
    ...[null, 1, [], "16"].map((handlers) => ({ handlers })),
    ...[0, -1, 1.5, Infinity, Number.NaN, "1", null].map((maxInFlight) => ({
      handlers: { maxInFlight },
    })),
    ...[0, -1, 1.5, Infinity, Number.NaN, "1", null].map((maxOverdue) => ({
      handlers: { maxOverdue },
    })),
    ...[0, -1, 1.5, Infinity, Number.NaN, "1", null].flatMap((bound) => [
      { handlers: { maxOrphanedPerIdentity: bound } },
      { handlers: { maxOrphaned: bound } },
    ]),
    ...[0, -1, Number.NaN, -Infinity, "1", true].map((deadlineMs) => ({
      handlers: { deadlineMs },
    })),
    ...[null, {}, "pass", [null], [() => {}, {}], Array(1)].map((middleware) => ({ middleware })),
  ])("are refused: %o", (options) => {
    expect(() => create(options)).toThrow(TypeError);
  });

  it("are read once, and the list of middleware is copied", () => {
    let reads = 0;
    const handlers = {
      get maxInFlight() {
        return ++reads;
      },
    };
    const layer = () => {};
    const middleware: unknown[] = [layer];
    const held = internals({ handlers, middleware });
    middleware.push(layer);
    expect(held.handlers).toMatchObject({ maxInFlight: 1 });
    expect(held.middleware).toEqual([layer]);
    expect(Object.isFrozen(held.middleware)).toBe(true);
  });
});

it("each side of a connection has the limits, middleware and scheduler of its endpoint", async () => {
  const times = { station: createVirtualTime(), csms: createVirtualTime() };
  const link = createMemoryLink();
  const ran: string[] = [];
  const options = (role: Role, deadlineMs: number) => ({
    offers: [offer16] as const,
    scheduler: times[role].scheduler,
    handlers: { deadlineMs },
    middleware: [
      (_: unknown, next: () => Promise<InboundOutcome>) => {
        ran.push(role);
        return next();
      },
    ],
  });
  const sessions = unwrap(
    connectMemory(createStation(options("station", 5)), createCsms(options("csms", 7)), { link }),
  );
  const signals: AbortSignal[] = [];
  const never = (_: unknown, { signal }: HandlerContext) => {
    signals.push(signal);
    return new Promise<never>(() => {});
  };
  onCall(sessions.station, "Reset", never);
  onCall(sessions.csms, "Heartbeat", never);
  await link.csms.write('[2,"a-1","Reset",{"type":"Soft"}]');
  await link.station.write('[2,"a-1","Heartbeat",{}]');
  expect(ran).toEqual(["station", "csms"]);
  const aborted = () => signals.map((signal) => signal.aborted);
  await times.station.advance(5);
  await times.csms.advance(6);
  expect(aborted()).toEqual([true, false]);
  await times.csms.advance(1);
  expect(aborted()).toEqual([true, true]);
});

it("bounds the overdue handlers per session: a reconnection starts from none", async () => {
  const time = createVirtualTime();
  const options = {
    offers: [offer16] as const,
    clock: time.clock,
    scheduler: time.scheduler,
  };
  const station = createStation(options);
  const csms = createCsms({
    ...options,
    handlers: { maxInFlight: 1, maxOverdue: 1, deadlineMs: 1000 },
  });
  const runs: Deferred[] = [];
  const never = () => {
    const run = deferred();
    runs.push(run);
    return run.promise as Promise<never>;
  };
  async function connect() {
    const link = createMemoryLink({ scheduler: time.scheduler });
    const sessions = unwrap(connectMemory(station, csms, { link, identity: "CS-1" }));
    const bounds: string[] = [];
    onCall(sessions.csms, "Heartbeat", never);
    onEvent(sessions.csms, "overload", ({ bound }) => void bounds.push(bound));
    const heartbeat = async (id: string) => {
      await link.station.write(`[2,"${id}","Heartbeat",{}]`);
      await time.advance(0);
    };
    return { link, bounds, heartbeat };
  }
  const before = await connect();
  await before.heartbeat("a-1");
  await time.advance(1000);
  await before.heartbeat("a-2");
  expect([runs.length, before.bounds]).toEqual([1, ["overdue"]]);
  before.link.disconnect(new Error("cable cut"));
  await time.advance(0);
  // The handler of the session before still runs, and is not counted.
  const after = await connect();
  await after.heartbeat("a-3");
  expect([runs.length, after.bounds]).toEqual([2, []]);
  for (const run of runs) run.resolve({ currentTime: at });
  await time.advance(1000);
});

it("a message refused for the bound runs no middleware", async () => {
  let ran = 0;
  const { receive, frame } = held("2.1", "csms", {
    handlers: { maxInFlight: 1, ...none },
    middleware: [
      (_: never, next) => {
        ran += 1;
        return next();
      },
    ],
  });
  for (const id of ["a-1", "a-2"]) await receive(frame(id));
  expect(ran).toBe(1);
});

describe.each(sides)("an answer on %s at a %s", (version, role) => {
  const accepted = { status: "Accepted", data: "é".repeat(200) };
  const refusal = callError("SecurityError", "é".repeat(50), { why: "é".repeat(200) });
  const { code, description, details } = refusal;
  /** Its text is larger than that of a bare InternalError. */
  const answers = {
    response: [accepted, [3, "a-1", accepted]],
    "call-error": [refusal, [4, "a-1", code, description, details]],
  } as const;
  const bytesOf = (frame: unknown) => new TextEncoder().encode(JSON.stringify(frame)).length;
  const incoming = [2, "a-1", "DataTransfer", { vendorId: "Limits" }];

  /** The handler gives `given`, unless the middleware does. */
  async function answered(
    given: unknown,
    maxBytes: number,
    middleware: NonNullable<NonNullable<Parameters<typeof openHandlers>[2]>["middleware"]>,
  ) {
    const opened = openHandlers(version, role, { limits: { maxBytes }, middleware });
    opened.handle(() => given, "DataTransfer");
    await opened.receive(incoming);
    return opened;
  }

  const shortCircuit = (given: unknown) => async () =>
    given === refusal ? refusal : { kind: "response", payload: given };
  describe.each(["response", "call-error"] as const)("that is a %s", (kind) => {
    const [given, frame] = answers[kind];
    it.each([
      ["of a handler", "response", []],
      ["of a handler, with middleware", "response", [pass]],
      ["of middleware", "middleware", [shortCircuit(given)]],
      ["of middleware within another", "middleware", [pass, shortCircuit(given)]],
    ] as const)("%s is InternalError, reported once, when it does not fit", async (...row) => {
      const [, reason, middleware] = row;
      const fits = await answered(given, bytesOf(frame), middleware);
      expect([fits.written(), fits.faults, fits.time.pending]).toEqual([[frame], [], 0]);
      const large = await answered(given, bytesOf(frame) - 1, middleware);
      expect(large.written()).toEqual([error("InternalError")]);
      expect(large.faults).toEqual([fault(reason, "DataTransfer")]);
      expect(large.time.pending).toBe(0);
    });
  });
});
