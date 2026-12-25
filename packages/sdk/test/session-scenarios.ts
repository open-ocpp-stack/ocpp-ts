// Random uses of sessions over memory links, and what must hold during each one.
import { isDeepStrictEqual } from "node:util";

import * as fc from "fast-check";

import { createCsms, createStation, onCall, onEvent, onSend, send, submit } from "../src/index.js";
import type { IdGenerator, Operation, Result, Role } from "../src/index.js";
import { createSeededIds, createVirtualTime } from "../src/testing/index.js";
import { connectMemory, createMemoryLink } from "../src/transports/memory.js";
import type { MemoryDelivery, MemoryFrame, MemoryLink } from "../src/transports/memory.js";
import { deferred, eventTypes, peerOf } from "./rpc-integration-pair.js";
import type { Deferred, Edition } from "./rpc-integration-pair.js";
import { offer16, offer201, offer21, untyped, unwrap } from "./session-peer.js";

type Deadline = number | null | undefined;
interface GivenDeadlines {
  readonly queueMs: Deadline;
  readonly responseMs: Deadline;
  readonly totalMs: Deadline;
}

/** `on` counts the connections back from the last one, `which` the candidates. */
export type Action =
  | ({ readonly kind: "submit"; readonly side: Role; readonly on: number } & GivenDeadlines)
  /** Of a 2.1 station. Nothing for the others. */
  | { readonly kind: "send"; readonly on: number; readonly count: number }
  /** Each of the next texts of `side` has it submit three CALLs when its event comes. */
  | { readonly kind: "chat"; readonly side: Role; readonly texts: number }
  /** The handler that a CALL of `side` reached ends. */
  | {
      readonly kind: "answer";
      readonly side: Role;
      readonly which: number;
      readonly how: "result" | "error";
    }
  /**
   * The peer of `side` writes a reply of its own on a connection: to any CALL that
   * `side` wrote on any connection of its identity, or to none. Ids are distinct by
   * identity only: under another, the id of a reply may be that of a later CALL.
   */
  | {
      readonly kind: "inject";
      readonly side: Role;
      readonly on: number;
      readonly which: number;
      readonly how: "result" | "error" | "unknown-id";
    }
  | { readonly kind: "cancel" | "abort"; readonly which: number }
  /** What becomes of the next text that the session of `side` writes. */
  | {
      readonly kind: "fault";
      readonly side: Role;
      readonly delivery: MemoryDelivery | { readonly kind: "refuse" };
    }
  | { readonly kind: "disconnect"; readonly on: number }
  /** Another connection of the same endpoints, under one of two station identities. */
  | { readonly kind: "connect"; readonly identity: Identity };

/** The first connection has the first. */
const identities = ["one", "two"] as const;
type Identity = (typeof identities)[number];

/** The handler options of both endpoints. */
export interface HandlerLimits {
  readonly maxInFlight: number;
  readonly maxOverdue: number;
  readonly maxOrphanedPerIdentity: number;
  readonly maxOrphaned: number;
  readonly deadlineMs: number | null;
}

/** Where what ends a handler is the scenario, and nothing refuses one. */
export const UNBOUNDED: HandlerLimits = {
  maxInFlight: 1_000,
  maxOverdue: 1_000,
  maxOrphanedPerIdentity: 1_000,
  maxOrphaned: 1_000,
  deadlineMs: null,
};

export interface Scenario {
  /** Whether the id generators give every id twice. */
  readonly stutter: boolean;
  readonly handlers: HandlerLimits;
  /** The actions of a burst happen at once. Then the time advances, by 0 ms or more. */
  readonly bursts: readonly { readonly actions: readonly Action[]; readonly thenMs: number }[];
  /** Whether every deadline elapses before the last disconnection, or after it. */
  readonly elapse: boolean;
}

const side = fc.constantFrom<Role>("station", "csms");
const which = fc.nat(7);
// The last connection most often.
const on = fc.constantFrom(0, 0, 0, 0, 1, 2);
const how = fc.constantFrom("result" as const, "error" as const);
const deadline: fc.Arbitrary<Deadline> = fc.oneof(
  { weight: 2, arbitrary: fc.constant(undefined) },
  { weight: 1, arbitrary: fc.constantFrom<Deadline>(0, 5, 20, null) },
);

const action: fc.Arbitrary<Action> = fc.oneof(
  {
    weight: 8,
    arbitrary: fc.record({
      kind: fc.constant("submit" as const),
      side,
      on,
      queueMs: deadline,
      responseMs: deadline,
      totalMs: deadline,
    }),
  },
  {
    weight: 2,
    arbitrary: fc.record({
      kind: fc.constant("send" as const),
      on,
      count: fc.constantFrom(1, 1, 3),
    }),
  },
  {
    weight: 1,
    arbitrary: fc.record({
      kind: fc.constant("chat" as const),
      side,
      texts: fc.integer({ min: 1, max: 3 }),
    }),
  },
  { weight: 8, arbitrary: fc.record({ kind: fc.constant("answer" as const), side, which, how }) },
  {
    weight: 4,
    arbitrary: fc.record({
      kind: fc.constant("inject" as const),
      side,
      on,
      which,
      how: fc.constantFrom(
        "result" as const,
        "result" as const,
        "error" as const,
        "unknown-id" as const,
      ),
    }),
  },
  {
    weight: 3,
    arbitrary: fc.record({ kind: fc.constantFrom("cancel" as const, "abort" as const), which }),
  },
  {
    weight: 3,
    arbitrary: fc.record({
      kind: fc.constant("fault" as const),
      side,
      delivery: fc.constantFrom<MemoryDelivery | { readonly kind: "refuse" }>(
        { kind: "drop" },
        { kind: "delay", ms: 5 },
        { kind: "delay", ms: 30 },
        { kind: "duplicate" },
        { kind: "duplicate", copies: 2, ms: 10 },
        { kind: "refuse" },
      ),
    }),
  },
  { weight: 1, arbitrary: fc.record({ kind: fc.constant("disconnect" as const), on }) },
  {
    // Twice as often as one disconnection: the orphan bounds need several connections.
    weight: 2,
    arbitrary: fc.record({
      kind: fc.constant("connect" as const),
      identity: fc.constantFrom(...identities),
    }),
  },
);

// Bounds low enough to be reached, and deadlines on both sides of those of the CALLs.
const handlerLimits: fc.Arbitrary<HandlerLimits> = fc.oneof(
  { weight: 1, arbitrary: fc.constant(UNBOUNDED) },
  {
    weight: 2,
    arbitrary: fc.record({
      maxInFlight: fc.constantFrom(1, 2, 3, 1_000),
      maxOverdue: fc.constantFrom(1, 2, 1_000),
      maxOrphanedPerIdentity: fc.constantFrom(1, 2, 1_000),
      // Most often at or below the bound of an identity, which is checked first.
      maxOrphaned: fc.constantFrom(1, 1, 3, 1_000),
      deadlineMs: fc.constantFrom(null, 5, 20, 60),
    }),
  },
);

export const scenarios: fc.Arbitrary<Scenario> = fc.record({
  stutter: fc.boolean(),
  bursts: fc.array(
    fc.record({
      actions: fc.array(action, { minLength: 1, maxLength: 5 }),
      thenMs: fc.constantFrom(0, 0, 0, 1, 5, 10, 60),
    }),
    // The default size draws most often a burst or two.
    { maxLength: 12, size: "large" },
  ),
  elapse: fc.boolean(),
  // Last, which leaves the rest as the seeds drew it before.
  handlers: handlerLimits,
});

const MAX_OPEN = 2;
const limits = { maxMessages: 2 };
const defaults = { queueMs: 50, responseMs: 40, totalMs: null };
/** Longer than every deadline and every delay. */
const FOREVER = 1_000;

const offers = { "1.6": offer16, "2.0.1": offer201, "2.1": offer21 };

/** A CALL or a SEND, whose payload carries a marker of its own. */
interface Submitted {
  readonly marker: string;
  readonly kind: "call" | "send";
  readonly side: Role;
  readonly connection: Connection;
  /** The burst of its submission. */
  readonly burst: number;
  readonly at: number;
  /** Among the submissions and the texts. */
  readonly order: number;
  readonly deadlines: Readonly<Record<keyof typeof defaults, number | null>>;
  /** The CALLs that waited before it. */
  readonly waiting: number;
  readonly controller: AbortController;
  operation?: Operation<unknown>;
  /** Once it is submitted. */
  messageId?: string;
  gaveUp: boolean;
  /** Its text, which a transport may refuse. */
  text?: {
    readonly messageId: string;
    readonly at: number;
    readonly order: number;
    readonly refused: boolean;
  };
  settled?: { readonly result: Result<unknown, Failed>; readonly at: number };
}
/** What the events tell of the CALLs of one side: an id never written may be given again. */
interface ToldCalls {
  /** Their ids, in order. */
  readonly queued: string[];
  /** Their ids and reasons, in the order of the `unanswered-call` events. */
  readonly unanswered: string[];
}
const toldCalls = (): ToldCalls => ({ queued: [], unanswered: [] });
/** A CALL or a SEND whose handler ran. */
interface Handled {
  /** The side whose handler it is. */
  readonly side: Role;
  readonly connection: Connection;
  readonly type: number;
  readonly messageId: string;
  readonly at: number;
  readonly signal: AbortSignal;
  /** Its handler ended. `quiet` as for `Connection.ended`. */
  ended?: { readonly at: number; readonly quiet: number; readonly how: "result" | "error" };
  /** Its deadline. `open`: its connection was still open then. */
  expired?: { readonly at: number; readonly open: boolean };
  replied: boolean;
}

/** A CALL or a SEND that reached a session, until the session runs its handler or refuses it. */
interface Arriving {
  readonly side: Role;
  readonly connection: Connection;
  readonly type: number;
  readonly messageId: string;
  bound?: Bound;
  handled?: Handled;
  /** The session ignored it: a copy of a CALL that it is handling. */
  copied?: boolean;
  /** The session refuses it at once: whether its connection was still open then. */
  readonly open: boolean;
  replied: boolean;
}

const bounds = ["in-flight", "overdue", "orphaned-per-identity", "orphaned"] as const;
type Bound = (typeof bounds)[number];

interface Failed {
  readonly kind: string;
  readonly reason?: string;
  readonly deadline?: string;
  readonly cause?: unknown;
}

interface Connection {
  readonly name: string;
  readonly identity: Identity;
  readonly link: MemoryLink;
  readonly sessions: Readonly<Record<Role, object>>;
  /** `quiet`: the microtasks settled since the start, then. */
  ended?: { readonly burst: number; readonly at: number; readonly quiet: number };
  /** The messages that reach a side, unless the connection ends first. */
  readonly arrivals: {
    readonly to: Role;
    readonly type: number;
    readonly messageId: string;
    readonly payload: unknown;
    readonly at: number;
  }[];
  /** When the tasks of the link run. */
  readonly tasks: number[];
  /** What the sessions handed over, and what their events say of it. */
  readonly written: { readonly from: Role; readonly type: number; readonly messageId: string }[];
  readonly reportedOutgoing: {
    readonly from: Role;
    readonly type: number;
    readonly messageId: string;
  }[];
  readonly sequence: Record<Role, number>;
  readonly told: Readonly<Record<Role, ToldCalls>>;
}

/** The type, the id, the payload and the marker of a text that this file or a session wrote. */
function read(raw: string) {
  const frame = JSON.parse(raw) as readonly unknown[];
  const [type, messageId] = frame as readonly [number, string];
  const payload = frame.at(-1) as { data?: unknown };
  const { data } = payload;
  const marker = type === 6 ? (data as { v: string }[])[0]!.v : String(data).split(" ")[0]!;
  return { type, messageId, payload, marker };
}

function must(holds: boolean, what: string, ...details: readonly unknown[]): asserts holds {
  if (!holds) throw new Error([what, ...details.map((detail) => fc.stringify(detail))].join(" "));
}

/**
 * The ids of the messages of an endpoint. Those of its connections, drawn while
 * `connecting`, come apart: they move neither the stutter nor `last`.
 */
function ids(
  seed: number,
  stutter: boolean,
  connecting: () => boolean,
): IdGenerator & { last: string } {
  const seeded = createSeededIds(seed);
  let count = 0;
  let connections = 0;
  return {
    last: "",
    next() {
      if (connecting()) return `connection-${++connections}`;
      count += 1;
      if (!stutter || count % 2 === 1) this.last = seeded.next();
      return this.last;
    },
  };
}

const labelOf = (result: Result<unknown, Failed>): string =>
  result.ok
    ? "success"
    : [result.error.kind, result.error.reason ?? result.error.deadline].filter(Boolean).join(" ");

/** Plays a scenario. Throws on the first thing that does not hold. */
export async function play(version: Edition, scenario: Scenario, seeds = { station: 1, csms: 2 }) {
  const time = createVirtualTime();
  const { clock, scheduler } = time;
  const now = () => clock.now();
  /** The texts, the events and the outcomes, in order. */
  const trace: string[] = [];
  /** What the scenario met. */
  const met = new Set<string>();

  let connecting = false;
  const generators = {
    station: ids(seeds.station, scenario.stutter, () => connecting),
    csms: ids(seeds.csms, scenario.stutter, () => connecting),
  };
  const options = (role: Role) => ({
    offers: [offers[version]] as const,
    clock,
    scheduler,
    ids: generators[role],
    limits,
    deadlines: defaults,
    handlers: scenario.handlers,
  });
  const endpoints = {
    station: createStation(options("station")),
    csms: createCsms(options("csms")),
  };

  const connections: Connection[] = [];
  const submitted = new Map<string, Submitted>();
  const faults: Record<Role, Extract<Action, { kind: "fault" }>["delivery"][]> = {
    station: [],
    csms: [],
  };
  const chats = { station: 0, csms: 0 };
  const handling: {
    readonly caller: Role;
    readonly marker: string;
    readonly answer: Deferred;
    readonly handled: Handled;
  }[] = [];
  const handled: Handled[] = [];
  /** The refused CALLs and SENDs. */
  const refusals: Arriving[] = [];
  let arriving: Arriving | undefined;
  /** How many times the microtasks settled: a handler that ended before has settled. */
  let quiet = 0;
  // Of the CALLs and the SENDs of each endpoint, over the connections of each identity.
  const usedIds = new Map<string, Set<string>>();
  const usedIdsOf = (from: Role, { identity }: Connection): Set<string> => {
    const key = `${from} ${identity}`;
    const used = usedIds.get(key) ?? new Set<string>();
    usedIds.set(key, used);
    return used;
  };
  const usedTexts = new Set<string>();
  let injecting = false;
  let serial = 0;
  let order = 0;
  let burst = 0;

  const open = () => connections.filter(({ ended }) => ended === undefined);
  const response = (marker: string) => ({
    status: "Accepted",
    data: `${marker} reply ${++serial}`,
  });

  /** The replies to a CALL that arrived by now. */
  const replies = ({ connection, side: to }: Submitted, messageId: string) =>
    connection.arrivals.filter(
      (arrival) =>
        arrival.to === to &&
        (arrival.type === 3 || arrival.type === 4) &&
        arrival.messageId === messageId &&
        arrival.at <= (connection.ended?.at ?? now()),
    );

  /** Whether a CALL is written, without a reply and not timed out. */
  const isInFlight = (call: Submitted): boolean =>
    call.text !== undefined &&
    !call.text.refused &&
    replies(call, call.text.messageId).length === 0 &&
    now() < call.text.at + (call.deadlines.responseMs ?? Infinity);

  const callsOf = (connection: Connection, from: Role) =>
    [...submitted.values()].filter(
      (one) => one.kind === "call" && one.connection === connection && one.side === from,
    );

  // A session runs a handler, or refuses its message, as soon as the message
  // arrives; a handler that ended frees its place some microtasks later. `lower`
  // counts the handlers that surely hold one, `upper` those that may.
  type Count = "lower" | "upper";
  const holds = (one: Handled, count: Count): boolean =>
    one.ended === undefined || (count === "upper" && one.ended.quiet === quiet);
  /** The session was told of the end of its connection, which orphans its handlers. */
  const isAborted = ({ ended }: Connection, count: Count): boolean =>
    ended !== undefined && (count === "upper" || ended.quiet < quiet);
  const handledBy = (connection: Connection, by: Role) =>
    handled.filter((one) => one.connection === connection && one.side === by);
  /** The handlers of `by` on the other connections, running or orphaned, of these identities. */
  const elsewhere = (connection: Connection, by: Role, of: (identity: Identity) => boolean) =>
    handled.filter(
      (one) => one.side === by && one.connection !== connection && of(one.connection.identity),
    );
  // The bound of an identity counts the handlers of its other connections, running
  // or orphaned, and that of the endpoint the orphaned ones of every identity.
  function countOf(bound: Bound, connection: Connection, by: Role, count: Count): number {
    const held =
      bound === "in-flight" || bound === "overdue"
        ? handledBy(connection, by).filter(
            ({ expired }) => (expired === undefined) === (bound === "in-flight"),
          )
        : bound === "orphaned-per-identity"
          ? elsewhere(connection, by, (identity) => identity === connection.identity)
          : handled.filter((one) => one.side === by && isAborted(one.connection, count));
    return held.filter((one) => holds(one, count)).length;
  }
  const limitOf = (bound: Bound): number => {
    const { maxInFlight, maxOverdue, maxOrphanedPerIdentity, maxOrphaned } = scenario.handlers;
    const limits: Record<Bound, number> = {
      "in-flight": maxInFlight,
      overdue: maxOverdue,
      "orphaned-per-identity": maxOrphanedPerIdentity,
      orphaned: maxOrphaned,
    };
    return limits[bound];
  };
  const observe = (what: () => void): void => {
    try {
      what();
    } catch (error) {
      violation ??= error;
    }
  };

  function arrive(connection: Connection, by: Role, type: number, messageId: string): void {
    resolveArrival();
    if (type === 2 || type === 6)
      arriving = {
        side: by,
        connection,
        type,
        messageId,
        open: !isAborted(connection, "upper"),
        replied: false,
      };
  }

  /** Once the session ran the handler of what arrived, or refused it. */
  function resolveArrival(): void {
    const given = arriving;
    arriving = undefined;
    if (given === undefined || given.handled !== undefined) return;
    if (given.copied) return;
    refusals.push(given);
    // The scenario only repeats a text as it is: nothing takes the id of another CALL.
    must(given.bound !== undefined, "refused for nothing:", given.type, given.messageId);
  }

  /** The session ignored a copy: its first CALL must still be running, and owes the one reply. */
  function ignored(connection: Connection, by: Role, messageId: string): void {
    must(isArriving(connection, by, messageId), "a copy of nothing that arrived:", messageId);
    const twin = handledBy(connection, by).some(
      (one) =>
        one.type === 2 &&
        one.messageId === messageId &&
        one.expired === undefined &&
        holds(one, "upper"),
    );
    must(arriving!.type === 2 && twin, "ignored for nothing:", arriving!.type, messageId);
    arriving!.copied = true;
    met.add("a copy of a CALL being handled");
  }

  function isArriving(connection: Connection, by: Role, messageId: string): boolean {
    return (
      arriving?.connection === connection &&
      arriving.side === by &&
      arriving.messageId === messageId &&
      arriving.bound === undefined &&
      arriving.handled === undefined
    );
  }

  function run(
    connection: Connection,
    by: Role,
    type: number,
    { messageId, signal }: { readonly messageId: string; readonly signal: AbortSignal },
  ): Handled {
    const one: Handled = {
      side: by,
      connection,
      type,
      messageId,
      at: now(),
      signal,
      replied: false,
    };
    observe(() => {
      must(isArriving(connection, by, messageId), "a handler of nothing that arrived:", messageId);
      arriving!.handled = one;
      for (const bound of bounds) {
        const count = countOf(bound, connection, by, "lower");
        must(count < limitOf(bound), `beyond the handler bound ${bound}:`, messageId, count);
      }
      // Under one identity, the handlers of the other one would have refused it: its
      // own are below the bound, as counted above.
      const all = elsewhere(connection, by, () => true).filter((other) => holds(other, "lower"));
      if (all.length >= limitOf("orphaned-per-identity")) {
        met.add("a handler run past the bound of another identity");
      }
      const twin = handledBy(connection, by).some(
        (other) =>
          type === 2 &&
          other.type === 2 &&
          other.messageId === messageId &&
          other.expired === undefined &&
          holds(other, "lower"),
      );
      must(!twin, "two handlers of one id:", messageId);
    });
    handled.push(one);
    return one;
  }

  function overloaded(
    connection: Connection,
    by: Role,
    { messageType, messageId, bound }: { messageType: number; messageId: string; bound: Bound },
  ): void {
    must(isArriving(connection, by, messageId), "an overload of nothing that arrived:", messageId);
    must(arriving!.type === messageType, "an overload of another type:", messageId);
    arriving!.bound = bound;
    met.add("overload");
    met.add(`overload ${bound}`);
    for (const before of bounds.slice(0, bounds.indexOf(bound))) {
      const count = countOf(before, connection, by, "lower");
      must(count < limitOf(before), `refused for ${bound} at the bound ${before}:`, messageId);
    }
    const count = countOf(bound, connection, by, "upper");
    must(count >= limitOf(bound), `refused below the handler bound ${bound}:`, messageId, count);
    const own = handled.filter(
      (one) =>
        one.side === by &&
        one.connection.identity === connection.identity &&
        isAborted(one.connection, "upper") &&
        holds(one, "upper"),
    );
    if (bound === "orphaned" && own.length === 0) met.add("overload orphaned of another identity");
  }

  function expire(connection: Connection, by: Role, messageId: string): void {
    const one = handledBy(connection, by).find(
      (other) =>
        other.messageId === messageId && other.expired === undefined && other.ended === undefined,
    );
    must(one !== undefined, "a deadline of no running handler:", messageId);
    const { deadlineMs } = scenario.handlers;
    must(
      deadlineMs !== null && now() === one.at + deadlineMs,
      "a handler deadline out of time:",
      messageId,
    );
    must(one.signal.aborted, "a handler deadline that aborts nothing:", messageId);
    one.expired = { at: now(), open: !isAborted(connection, "upper") };
    met.add("handler-deadline");
  }

  /** What a reply of `from` answers: a CALL that it refused, or whose handler ran. */
  function checkAnswer(connection: Connection, from: Role, raw: string): void {
    const [type, messageId, code] = JSON.parse(raw) as readonly [number, string, unknown];
    const refusal = refusals.find(
      (one) =>
        one.connection === connection &&
        one.side === from &&
        one.type === 2 &&
        one.messageId === messageId &&
        !one.replied,
    );
    if (type === 4 && code === "GenericError" && refusal) {
      refusal.replied = true;
      return;
    }
    const one = handledBy(connection, from).find(
      ({ type: of, messageId: id, replied, expired, ended }) =>
        of === 2 &&
        id === messageId &&
        !replied &&
        (type === 3
          ? expired === undefined && ended?.how === "result"
          : code === "InternalError" && (expired !== undefined || ended?.how === "error")),
    );
    must(one !== undefined, "a reply that answers nothing:", raw);
    one.replied = true;
  }

  /** At rest: every handler past its deadline has expired. */
  function checkHandlers(): void {
    resolveArrival();
    const { deadlineMs } = scenario.handlers;
    if (deadlineMs === null) return;
    for (const one of handled) {
      if (one.expired !== undefined) continue;
      const due = one.at + deadlineMs;
      const end = Math.min(one.ended?.at ?? Infinity, one.connection.ended?.at ?? Infinity);
      must(due > now() || end < due, "no handler deadline:", one.messageId, due);
    }
  }

  /**
   * At the final rest: a session wrote, or tried to write, the CALLERROR of each
   * CALL it refused and of each handler of a CALL that expired, and the reply of
   * each handler of a CALL that ended, while their connection was open. A handler
   * that ended in the burst that ended its connection may not have replied.
   */
  function checkReplies(): void {
    for (const one of refusals) {
      if (one.type !== 2 || !one.open) continue;
      must(one.replied, "a refused CALL without its CALLERROR:", one.messageId, one.bound);
    }
    for (const one of handled) {
      if (one.type !== 2) continue;
      const { expired, ended, connection } = one;
      const owed = expired
        ? expired.open
        : ended !== undefined && (connection.ended?.quiet ?? Infinity) > ended.quiet;
      must(!owed || one.replied, "a handler of a CALL without its reply:", one.messageId);
    }
  }

  function checkRequest(connection: Connection, from: Role, raw: string, refused: boolean): void {
    const { type, messageId, marker } = read(raw);
    const origin = submitted.get(marker);
    must(origin?.connection === connection && origin.side === from, "of another session:", raw);
    const used = usedIdsOf(from, connection);
    must(!used.has(messageId), "an id was used twice:", raw);
    used.add(messageId);
    must(origin.settled === undefined, "written once settled:", raw);
    // Written at once, it has the last id.
    must((origin.messageId ?? generators[from].last) === messageId, "not its id:", raw);
    // Markers are in the order of submission.
    for (const other of submitted.values()) {
      if (other.kind !== origin.kind || other.connection !== connection || other.side !== from) {
        continue;
      }
      const isLater = Number(other.marker.slice(1)) > Number(marker.slice(1));
      must(!isLater || other.text === undefined, "overtaken:", raw);
      if (type === 2) must(!isInFlight(other), "two CALLs in flight:", other.marker, raw);
    }
    origin.text = { messageId, at: now(), order: ++order, refused };
  }

  function checkReply(connection: Connection, from: Role, raw: string): void {
    const { type, messageId } = read(raw);
    const isSame = (one: { readonly type: number; readonly messageId: string }) =>
      one.messageId === messageId && (one.type === 3 || one.type === 4);
    const before = connection.written.filter((one) => one.from === from && isSame(one));
    const calls = connection.arrivals.filter(
      (one) => one.to === from && one.type === 2 && one.messageId === messageId && one.at <= now(),
    );
    must(type === 3 || type === 4, "an unexpected text:", raw);
    must(before.length < calls.length, "more replies than CALLs:", raw);
    checkAnswer(connection, from, raw);
  }

  // Thrown later: a session takes what the transport throws as a refused write.
  let violation: unknown;
  const checkText = (connection: Connection, from: Role, raw: string, refused: boolean): void => {
    try {
      resolveArrival();
      const { type } = read(raw);
      // Every refusal with an error is the same text. Their number is checked.
      must(type === 4 || !usedTexts.has(raw), "written twice:", raw);
      if (type === 2 || type === 6) checkRequest(connection, from, raw, refused);
      else checkReply(connection, from, raw);
    } catch (error) {
      violation ??= error;
    }
    usedTexts.add(raw);
  };

  const intercept =
    (get: () => Connection) =>
    ({ from, raw }: MemoryFrame): MemoryDelivery => {
      const connection = get();
      const { type, messageId, payload } = read(raw);
      const delivery = (injecting ? undefined : faults[from].shift()) ?? { kind: "deliver" };
      const refused = delivery.kind === "refuse";
      const by = injecting ? `the peer of ${peerOf[from]}` : from;
      trace.push(`${now()} ${connection.name} ${by} ${delivery.kind} ${raw}`);
      if (!injecting) {
        checkText(connection, from, raw, refused);
        if (!refused) connection.written.push({ from, type, messageId });
      }
      if (refused) throw new Error("refused");
      const arrive = (afterMs: number) =>
        connection.arrivals.push({
          to: peerOf[from],
          type,
          messageId,
          payload,
          at: now() + afterMs,
        });
      if (delivery.kind === "delay") arrive(delivery.ms);
      else if (delivery.kind !== "drop") arrive(0);
      if (delivery.kind === "duplicate") {
        for (let copy = 0; copy < (delivery.copies ?? 1); copy += 1) arrive(delivery.ms ?? 0);
      }
      if ("ms" in delivery && delivery.ms !== undefined) connection.tasks.push(now() + delivery.ms);
      return delivery;
    };

  function connect(identity: Identity): void {
    if (open().length >= MAX_OPEN) return;
    let connection!: Connection;
    const link = createMemoryLink({ scheduler, intercept: intercept(() => connection) });
    connecting = true;
    let opened;
    try {
      opened = connectMemory(endpoints.station, endpoints.csms, { link, identity });
    } finally {
      connecting = false;
    }
    const { station, csms } = unwrap(opened);
    const sessions = { station, csms };
    connection = {
      name: `#${connections.length} ${identity}`,
      identity,
      link,
      sessions,
      arrivals: [],
      tasks: [],
      written: [],
      reportedOutgoing: [],
      sequence: { station: 0, csms: 0 },
      told: { station: toldCalls(), csms: toldCalls() },
    };
    connections.push(connection);
    if (open().length > 1) met.add("connections at once");
    if (connections.length > open().length) met.add("a connection after another");
    for (const role of ["station", "csms"] as const) {
      const { sequence, reportedOutgoing, name } = connection;
      const { queued, unanswered } = connection.told[role];
      onEvent(sessions[role], "message-queued", ({ messageType, messageId }) => {
        if (messageType === 2) queued.push(messageId);
      });
      onEvent(sessions[role], "unanswered-call", ({ messageId, sent, reason }) => {
        unanswered.push(`${messageId} ${sent} ${reason}`);
      });
      for (const type of eventTypes) {
        onEvent(sessions[role], type, (event) => {
          trace.push(`${now()} ${name} ${role} event ${JSON.stringify(event)}`);
          // It throws in an observer: the numbers are checked later.
          sequence[role] = event.sequence > sequence[role] ? event.sequence : NaN;
          if (event.type === "late-response") met.add(`a reply that is ${event.reply}`);
          if (event.type === "frame" && event.direction === "incoming") {
            observe(() => arrive(connection, role, event.messageType, event.messageId));
          }
          if (event.type === "duplicate-call") {
            observe(() => ignored(connection, role, event.messageId));
          }
          if (event.type === "overload") observe(() => overloaded(connection, role, event));
          if (event.type === "handler-error" && event.reason === "deadline") {
            observe(() => expire(connection, role, event.messageId));
          }
          if (event.type === "frame" && event.direction === "outgoing") {
            const { messageType, messageId } = event;
            reportedOutgoing.push({ from: role, type: messageType, messageId });
            chat(connection, role);
          }
        });
      }
      untyped(
        onCall,
        sessions[role],
        "DataTransfer",
        ({ data }: { readonly data: string }, context: Parameters<typeof run>[3]) => {
          const answer = deferred();
          const one = run(connection, role, 2, context);
          handling.push({ caller: peerOf[role], marker: data, answer, handled: one });
          return answer.promise;
        },
      );
    }
    if (version === "2.1") {
      untyped(
        onSend,
        csms,
        "NotifyPeriodicEventStream",
        (_: unknown, context: Parameters<typeof run>[3]) => {
          run(connection, "csms", 6, context).ended = { at: now(), quiet, how: "result" };
        },
      );
    }
  }

  const connectionOn = (back: number) => connections[connections.length - 1 - back];

  function follow(one: Submitted, outcome: Promise<Result<unknown, unknown>>): void {
    void outcome.then((result) => {
      trace.push(`${now()} ${one.marker} ${JSON.stringify(result)}`);
      one.settled = { result: result as Result<unknown, Failed>, at: now() };
    });
  }

  function submitOn(
    connection: Connection,
    role: Role,
    kind: "call" | "send",
    given?: GivenDeadlines,
  ) {
    const marker = `m${submitted.size}`;
    const calls = callsOf(connection, role);
    const one: Submitted = {
      marker,
      kind,
      side: role,
      connection,
      burst,
      at: now(),
      order: ++order,
      deadlines: {
        queueMs: given?.queueMs === undefined ? defaults.queueMs : given.queueMs,
        responseMs: given?.responseMs === undefined ? defaults.responseMs : given.responseMs,
        totalMs: given?.totalMs ?? null,
      },
      waiting: calls.filter(({ operation }) => operation?.state === "queued").length,
      controller: new AbortController(),
      gaveUp: false,
    };
    // First: its text may be written at once.
    submitted.set(marker, one);
    const session = connection.sessions[role];
    if (kind === "send") {
      const data = [{ t: 0, v: marker }];
      const stream = { id: 0, pending: 0, basetime: "2026-01-01T00:00:00Z", data };
      const outcome = untyped(send, session, "NotifyPeriodicEventStream", stream);
      one.messageId = generators[role].last;
      return follow(one, outcome as Promise<Result<unknown, unknown>>);
    }
    const request = { vendorId: "Scenario", data: marker };
    one.operation = untyped(submit, session, "DataTransfer", request, {
      signal: one.controller.signal,
      deadlines: given,
    }) as Operation<unknown>;
    one.messageId = generators[role].last;
    must(one.messageId === one.operation.messageId, "not the id of the generator:", marker);
    const waiting = calls.filter(({ operation }) => operation?.state === "queued").length;
    const isWaiting = one.operation.state === "queued";
    must(!isWaiting || waiting < limits.maxMessages, "beyond the bound:", marker);
    follow(one, one.operation.outcome);
  }

  function chat(connection: Connection, role: Role): void {
    if (chats[role] === 0) return;
    chats[role] -= 1;
    met.add("a CALL submitted by a listener");
    try {
      for (let count = 0; count < 3; count += 1) submitOn(connection, role, "call");
    } catch (error) {
      violation ??= error;
    }
  }

  function inject({
    side: to,
    on: back,
    which: index,
    how: kind,
  }: Extract<Action, { kind: "inject" }>) {
    const connection = connectionOn(back);
    if (connection?.ended !== undefined || connection === undefined) return;
    const candidates = [...submitted.values()].filter(
      (one) =>
        one.side === to &&
        one.kind === "call" &&
        one.text !== undefined &&
        one.connection.identity === connection.identity,
    );
    const target = candidates.at(-1 - (index % Math.max(candidates.length, 1)));
    if (kind !== "unknown-id" && target === undefined) return;
    const messageId = kind === "unknown-id" ? `unknown-${++serial}` : target!.text!.messageId;
    const frame =
      kind === "error"
        ? [4, messageId, "InternalError", "", {}]
        : [3, messageId, response(target?.marker ?? "none")];
    injecting = true;
    void connection.link[peerOf[to]].write(JSON.stringify(frame));
    injecting = false;
  }

  function act(given: Action): void {
    switch (given.kind) {
      case "submit": {
        const connection = connectionOn(given.on);
        if (connection) submitOn(connection, given.side, "call", given);
        return;
      }
      case "send": {
        const connection = connectionOn(given.on);
        if (!connection || version !== "2.1") return;
        for (let count = 0; count < given.count; count += 1) {
          submitOn(connection, "station", "send");
        }
        return;
      }
      case "chat":
        chats[given.side] += given.texts;
        return;
      case "answer": {
        const reached = handling.filter(({ caller }) => caller === given.side);
        const one = reached[given.which % Math.max(reached.length, 1)];
        if (!one) return;
        handling.splice(handling.indexOf(one), 1);
        one.handled.ended = { at: now(), quiet, how: given.how };
        if (given.how === "result") one.answer.resolve(response(one.marker));
        else one.answer.reject(new Error("the handler failed"));
        return;
      }
      case "inject":
        return inject(given);
      case "cancel":
      case "abort": {
        const calls = [...submitted.values()].filter(({ kind }) => kind === "call");
        const one = calls.at(-1 - (given.which % Math.max(calls.length, 1)));
        if (!one) return;
        one.gaveUp = true;
        if (given.kind === "abort") one.controller.abort(one.marker);
        else one.operation!.cancel(one.marker);
        return;
      }
      case "fault":
        return void faults[given.side].push(given.delivery);
      case "disconnect": {
        const connection = connectionOn(given.on);
        if (!connection || connection.ended) return;
        connection.ended = { burst, at: now(), quiet };
        connection.link.disconnect("cut");
        return;
      }
      case "connect":
        return connect(given.identity);
    }
  }

  /** The link had ended, and the session was told of it a microtask later. */
  const missedTheEnd = ({ connection, burst: own }: Submitted): boolean =>
    connection.ended?.burst === own;

  /** Whether its id was written on another connection while it waited. */
  const isTaken = (taken: Submitted): boolean =>
    [...submitted.values()].some(
      (one) =>
        one.side === taken.side &&
        one.connection !== taken.connection &&
        one.connection.identity === taken.connection.identity &&
        one.messageId === taken.messageId &&
        (one.text === undefined ? missedTheEnd(one) : one.text.order > taken.order),
    );

  function checkFailure(one: Submitted, error: Failed, at: number): void {
    const { marker, text, connection, deadlines } = one;
    const elapsed = (from: number | undefined, deadlineMs: number | null) =>
      from !== undefined && deadlineMs !== null && at === from + deadlineMs;
    const name = error.reason ?? error.deadline;
    if (name === "canceled" || error.kind === "canceled") {
      must(one.gaveUp && error.cause === marker, "not canceled:", marker, error);
    }
    if (name === "closed" || error.kind === "closed") {
      must(connection.ended !== undefined && error.cause === "cut", "not closed:", marker, error);
    }
    if (name === "queue") must(elapsed(one.at, deadlines.queueMs), "too early:", marker, error);
    if (name === "total" || name === "total-deadline") {
      must(elapsed(one.at, deadlines.totalMs), "too early:", marker, error);
    }
    if (name === "response-deadline") {
      must(elapsed(text?.at, deadlines.responseMs), "too early:", marker, error);
    }
    switch (error.kind) {
      case "queue-full":
        must(one.kind === "send" || one.waiting >= limits.maxMessages, "not full:", marker);
      // fallthrough
      case "canceled":
      case "deadline":
      case "closed":
        return must(text === undefined, "it was written:", marker, error);
      case "transport":
        if (text !== undefined) return must(text.refused, "it was handed over:", marker, error);
        if (missedTheEnd(one)) return;
        must(isTaken(one), "nothing refused it:", marker, error);
        met.add("an id taken by the other connection");
        return;
      case "outcome-unknown":
        return must(text !== undefined || missedTheEnd(one), "never started:", marker, error);
      case "remote":
        return must(
          replies(one, text?.messageId ?? "").some(({ type }) => type === 4),
          "no such reply:",
          marker,
        );
      default:
        must(false, "an unexpected failure:", marker, error);
    }
  }

  const checked = new Set<Submitted>();
  function checkOutcome(one: Submitted): void {
    const { marker, operation, settled, text, connection } = one;
    const state = operation?.state;
    if (settled === undefined) {
      must(connection.ended === undefined, "unsettled on a connection that ended:", marker);
      // A SEND only waits for its write.
      if (state === "awaiting-response") must(isInFlight(one), "not in flight:", marker);
      else {
        must(state === "queued", "unsettled:", marker, state);
        must(text === undefined, "queued and written:", marker);
        must(callsOf(connection, one.side).some(isInFlight), "it waits for nothing:", marker);
        must(now() < one.at + (one.deadlines.queueMs ?? Infinity), "no queue deadline:", marker);
      }
      must(now() < one.at + (one.deadlines.totalMs ?? Infinity), "no total deadline:", marker);
      return;
    }
    const { result, at } = settled;
    if (operation !== undefined) {
      const failures = ["canceled", "outcome-unknown"];
      const expected = result.ok
        ? "completed"
        : (failures.find((kind) => kind === result.error.kind) ?? "failed");
      must(state === expected, "a state unlike its outcome:", marker, state, result);
    }
    if (checked.has(one)) return;
    checked.add(one);
    met.add(`${one.kind}: ${labelOf(result)}`);
    if (!result.ok) return checkFailure(one, result.error, at);
    must(text !== undefined && !text.refused, "not written:", marker);
    const { messageId } = text;
    if (one.kind === "send") {
      must(isDeepStrictEqual(result.value, { messageId, taken: true }), "receipt", result);
      return;
    }
    const [first] = replies(one, messageId).sort((one, other) => one.at - other.at);
    const value = result.value as { readonly data: string };
    must(
      replies(one, messageId).some(
        ({ type, at, payload }) =>
          type === 3 && at === first!.at && isDeepStrictEqual(payload, value),
      ),
      "not its first reply:",
      marker,
      value,
    );
    must(value.data.startsWith(`${marker} `), "the reply to another:", marker, value);
  }

  /** The timers that the sessions and the links need. */
  function expectedPending(): number {
    let pending = 0;
    for (const connection of open()) {
      pending += connection.tasks.filter((due) => due > now()).length;
      for (const one of submitted.values()) {
        if (one.connection !== connection) continue;
        const { queueMs, responseMs, totalMs } = one.deadlines;
        if (one.settled === undefined) {
          if (one.text === undefined && queueMs !== null) pending += 1;
          if (totalMs !== null) pending += 1;
        }
        // Even canceled: it holds back the next CALL until then.
        if (one.kind === "call" && isInFlight(one) && responseMs !== null) pending += 1;
      }
      // At rest, a handler that ended has settled.
      if (scenario.handlers.deadlineMs !== null) {
        const running = ({ expired, ended }: Handled) =>
          expired === undefined && ended === undefined;
        pending += handled.filter((one) => one.connection === connection && running(one)).length;
      }
    }
    return pending;
  }

  function check(): void {
    if (violation !== undefined) throw violation;
    checkHandlers();
    for (const one of submitted.values()) checkOutcome(one);
    for (const { sequence, name } of connections) {
      must(!Number.isNaN(sequence.station + sequence.csms), "event numbers of", name);
    }
    const expected = expectedPending();
    must(time.pending === expected, "timers:", time.pending, "instead of", expected);
  }

  async function settle(ms: number): Promise<void> {
    await time.advance(ms);
    quiet += 1;
    check();
  }

  connect(identities[0]);
  for (const { actions, thenMs } of scenario.bursts) {
    burst += 1;
    for (const given of actions) act(given);
    await settle(0);
    if (thenMs > 0) await settle(thenMs);
  }
  burst += 1;
  if (scenario.elapse) await settle(FOREVER);
  for (const connection of open()) {
    connection.ended = { burst, at: now(), quiet };
    connection.link.disconnect("cut");
  }
  await settle(0);
  must(time.pending === 0, "timers left:", time.pending);
  const texts = usedTexts.size;
  for (const { answer, marker, handled: one } of handling) {
    one.ended = { at: now(), quiet, how: "result" };
    answer.resolve(response(marker));
  }
  // Checks every outcome and every state again.
  await settle(FOREVER);
  must(usedTexts.size === texts, "written after the disconnection");
  checkReplies();
  for (const { written, reportedOutgoing } of connections) {
    for (const role of ["station", "csms"] as const) {
      const of = (list: Connection["written"]) => list.filter(({ from }) => from === role);
      must(isDeepStrictEqual(of(written), of(reportedOutgoing)), "events of the texts", written);
    }
  }
  // Each CALL taken into the queue that ended without a reply is told, once.
  for (const connection of connections) {
    for (const role of ["station", "csms"] as const) {
      const { queued, unanswered } = connection.told[role];
      const expected: string[] = [];
      let taken = 0;
      for (const one of submitted.values()) {
        if (one.kind !== "call" || one.connection !== connection || one.side !== role) continue;
        const { result } = one.settled!;
        // Those refused before the queue have no `message-queued` event. The id of one
        // without room may be given again.
        if (queued[taken] !== one.messageId) continue;
        if (!result.ok && result.error.kind === "queue-full") continue;
        taken += 1;
        if (result.ok || result.error.kind === "remote") continue;
        const { kind, reason, deadline } = result.error;
        const name = reason ?? (deadline === undefined ? kind : `${deadline}-deadline`);
        expected.push(`${one.messageId} ${kind === "outcome-unknown" ? "unknown" : "no"} ${name}`);
      }
      must(taken === queued.length, "a queued CALL of", role, "that nothing submitted");
      must(
        isDeepStrictEqual([...unanswered].sort(), expected.sort()),
        "ends",
        unanswered,
        expected,
      );
    }
  }
  const outcomes = [...submitted.values()].map(({ settled }) => labelOf(settled!.result));
  return { trace, met, outcomes };
}
