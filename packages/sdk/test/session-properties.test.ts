// The outgoing side of sessions, whatever their users, their peers and their
// connections do. `session-scenarios.ts` plays a scenario and holds what is checked.
import * as fc from "fast-check";
import { describe, expect, it, vi } from "vite-plus/test";

import type { Role } from "../src/index.js";
import {
  PROPERTY_TEST_TIMEOUT,
  assertProperty,
  isReplay,
  propertySettings,
} from "./property-settings.js";
import { editions, peerOf, watchRejections } from "./rpc-integration-pair.js";
import type { Edition } from "./rpc-integration-pair.js";
import { UNBOUNDED, play, scenarios } from "./session-scenarios.js";
import type { Action, HandlerLimits, Scenario } from "./session-scenarios.js";

vi.setConfig({ testTimeout: PROPERTY_TEST_TIMEOUT });

watchRejections();

/** Runs per version. */
const RUNS = 2000;

const calls = [
  "success",
  "remote",
  "queue-full",
  "canceled",
  "closed",
  "transport",
  "deadline queue",
  "deadline total",
  ...["canceled", "closed", "response-deadline", "total-deadline"].map(
    (reason) => `outcome-unknown ${reason}`,
  ),
].map((outcome) => `call: ${outcome}`);
const sends = ["success", "closed", "transport", "outcome-unknown closed"].map(
  (outcome) => `send: ${outcome}`,
);
const expected = [
  ...calls,
  ...["late", "duplicate", "unmatched"].map((reply) => `a reply that is ${reply}`),
  "a connection after another",
  "connections at once",
  "an id taken by the other connection",
  "a CALL submitted by a listener",
  "a copy of a CALL being handled",
  "overload",
  ...["in-flight", "overdue", "orphaned-per-identity", "orphaned"].map(
    (bound) => `overload ${bound}`,
  ),
  // What tells the bound of an identity from the bound in all.
  "overload orphaned of another identity",
  "a handler run past the bound of another identity",
  "handler-deadline",
];

it.each(editions)("hold whatever happens on OCPP %s", async (version) => {
  const met = new Set<string>();
  const property = fc.property(scenarios, async (scenario) => {
    for (const what of (await play(version, scenario)).met) met.add(what);
  });
  const settings = propertySettings();
  await assertProperty(property, RUNS, settings);
  if (isReplay(settings)) return;
  const missing = [...expected, ...(version === "2.1" ? sends : [])].filter(
    (what) => !met.has(what),
  );
  expect(missing).toEqual([]);
});

it.each(editions)(
  "give the same events and texts to the same seeds on OCPP %s",
  async (version) => {
    const tracesOf = async (seed: number, ids?: { station: number; csms: number }) => {
      const traces: (readonly string[])[] = [];
      for (const scenario of await fc.sample(scenarios, { seed, numRuns: 25 })) {
        traces.push((await play(version, scenario, ids)).trace);
      }
      return traces;
    };
    for (const seed of [20, 23]) {
      const traces = await tracesOf(seed);
      const lines = traces.flat();
      for (const kind of [
        " event ",
        " deliver ",
        " drop ",
        " delay ",
        " duplicate ",
        '"ok":true',
        // A connection of the second identity.
        " two ",
      ]) {
        expect(lines.filter((line) => line.includes(kind))).not.toEqual([]);
      }
      expect(await tracesOf(seed)).toEqual(traces);
      expect(await tracesOf(seed, { station: 3, csms: 4 })).not.toEqual(traces);
    }
  },
);

/** What the side of a retained scenario, and its peer, do. */
function actionsOf(side: Role) {
  const on = 0;
  const which = 0;
  return {
    submit: (deadlines: { queueMs?: number; responseMs?: number | null; totalMs?: number } = {}) =>
      ({
        kind: "submit",
        side,
        on,
        queueMs: undefined,
        responseMs: undefined,
        totalMs: undefined,
        ...deadlines,
      }) as const,
    /** The oldest CALL that reached its handler. */
    answer: { kind: "answer", side, which, how: "result" },
    refuse: { kind: "answer", side, which, how: "error" },
    /** A reply to the last CALL written, or to the one before. */
    reply: { kind: "inject", side, on, which, how: "result" },
    replyToLastButOne: { kind: "inject", side, on, which: 1, how: "result" },
    /** The last CALL, or the one before. */
    cancel: { kind: "cancel", which },
    cancelLastButOne: { kind: "cancel", which: 1 },
    abort: { kind: "abort", which },
    lose: { kind: "fault", side, delivery: { kind: "drop" } },
    refuseWrite: { kind: "fault", side, delivery: { kind: "refuse" } },
    repeat: { kind: "fault", side, delivery: { kind: "duplicate" } },
    delayReply: { kind: "fault", side: peerOf[side], delivery: { kind: "delay", ms: 60 } },
    repeatReply: { kind: "fault", side: peerOf[side], delivery: { kind: "duplicate" } },
    disconnect: { kind: "disconnect", on },
    /** Under the identity of the first connection, or another one. */
    connect: { kind: "connect", identity: "one" },
    connectOther: { kind: "connect", identity: "two" },
  } as const satisfies Record<string, Action | ((...given: never[]) => Action)>;
}

type Does = (actions: ReturnType<typeof actionsOf>) => readonly (readonly Action[])[];

interface Retained {
  /** The bursts, 5 ms apart. */
  readonly does: Does;
  readonly outcomes: readonly string[];
  readonly met?: readonly string[];
  readonly stutter?: boolean;
  /** Of both endpoints, unbounded otherwise. */
  readonly handlers?: Partial<HandlerLimits>;
}

const retained: Readonly<Record<string, Retained>> = {
  "a canceled CALL holds back the next one until its reply": {
    does: (x) => [[x.submit(), x.submit()], [x.cancelLastButOne], [x.answer], [x.answer]],
    outcomes: ["outcome-unknown canceled", "success"],
    met: ["a reply that is late"],
  },
  "a canceled CALL holds back the next one until its response deadline": {
    does: (x) => [
      [x.submit({ responseMs: 12 }), x.submit()],
      [x.cancelLastButOne],
      [x.submit()],
      [],
      [x.answer, x.answer],
      [x.answer],
    ],
    outcomes: ["outcome-unknown canceled", "success", "success"],
  },
  "a CALL without a response deadline holds back the next ones until the end": {
    does: (x) => [[x.submit({ responseMs: null, totalMs: 5 }), x.submit()], [], [x.disconnect]],
    outcomes: ["outcome-unknown total-deadline", "closed"],
  },
  "a reply that comes after its deadline, twice, while another CALL is in flight": {
    does: (x) => [
      [x.delayReply, x.submit({ responseMs: 5 })],
      [x.answer, x.submit({ responseMs: null })],
      ...Array.from({ length: 12 }, () => []),
      [x.replyToLastButOne],
      [x.answer],
    ],
    outcomes: ["outcome-unknown response-deadline", "success"],
    met: ["a reply that is late", "a reply that is duplicate"],
  },
  "a CALL and its reply that arrive twice": {
    does: (x) => [[x.repeat, x.submit()], [x.repeatReply, x.answer], [x.submit()], [x.answer]],
    outcomes: ["success", "success"],
    met: ["a copy of a CALL being handled", "a reply that is duplicate"],
  },
  "a lost CALL, and a CALL whose write is refused": {
    does: (x) => [
      [x.lose, x.submit({ responseMs: 5 })],
      [x.refuseWrite, x.submit(), x.submit()],
      [x.refuse],
    ],
    outcomes: ["outcome-unknown response-deadline", "transport", "remote"],
  },
  "a CALL submitted and canceled once the link has ended, before its session is told": {
    does: (x) => [[x.disconnect, x.submit(), x.cancel, x.submit()]],
    outcomes: ["outcome-unknown canceled", "closed"],
  },
  "a CALL aborted while it waits, with others that end with their connection": {
    does: (x) => [[x.submit(), x.submit()], [x.abort, x.submit()], [x.disconnect], [x.submit()]],
    outcomes: ["outcome-unknown closed", "canceled", "closed", "closed"],
  },
  "a reply to a CALL of the connection before, while one is in flight on the next": {
    does: (x) => [
      [x.submit()],
      [x.disconnect, x.connect, x.submit()],
      [x.replyToLastButOne],
      [x.replyToLastButOne, x.answer],
      [x.answer],
    ],
    outcomes: ["outcome-unknown closed", "success"],
    met: ["a reply that is unmatched", "a connection after another"],
  },
  "a reply to a CALL in flight on another connection": {
    does: (x) => [[x.submit(), x.connect, x.submit()], [x.replyToLastButOne], [x.answer, x.answer]],
    outcomes: ["success", "success"],
    met: ["a reply that is unmatched", "connections at once"],
  },
  "an id that another connection takes while it waits": {
    stutter: true,
    // The generator gives a, a, b, b: the second CALL waits with the id of the third.
    does: (x) => [[x.submit(), x.submit(), x.connect, x.submit()], [x.answer], [x.answer]],
    outcomes: ["success", "transport", "success"],
    met: ["an id taken by the other connection"],
  },
  "a total deadline, and more CALLs than may wait": {
    does: (x) => [
      [x.submit({ totalMs: 5 }), x.submit({ queueMs: 2 }), x.submit(), x.submit()],
      [x.answer],
      [x.reply],
    ],
    outcomes: ["outcome-unknown total-deadline", "deadline queue", "success", "queue-full"],
  },
  "a CALL refused while the handlers in flight are at their bound": {
    handlers: { maxInFlight: 1 },
    // The first handler outlives the response deadline of its CALL.
    does: (x) => [[x.submit({ responseMs: 5 })], [x.submit()], [x.answer]],
    outcomes: ["outcome-unknown response-deadline", "remote"],
    met: ["overload in-flight", "a reply that is late"],
  },
  "a handler past its deadline": {
    handlers: { deadlineMs: 5 },
    // Its end afterwards writes nothing.
    does: (x) => [[x.submit()], [x.answer]],
    outcomes: ["remote"],
    met: ["handler-deadline"],
  },
  "a CALL refused while the handlers past their deadline are at their bound": {
    handlers: { deadlineMs: 5, maxOverdue: 1 },
    does: (x) => [[x.submit()], [x.submit()], [x.answer]],
    outcomes: ["remote", "remote"],
    met: ["handler-deadline", "overload overdue"],
  },
  "a handler that outlived its connection holds back the next one": {
    handlers: { maxOrphanedPerIdentity: 1 },
    does: (x) => [
      [x.submit()],
      [x.disconnect],
      [x.connect, x.submit()],
      [x.answer],
      [x.submit()],
      [x.answer],
    ],
    outcomes: ["outcome-unknown closed", "remote", "success"],
    met: ["overload orphaned-per-identity", "a connection after another"],
  },
  "the bound of an identity refuses before the bound in all": {
    handlers: { maxOrphanedPerIdentity: 1, maxOrphaned: 1 },
    does: (x) => [
      [x.submit()],
      [x.disconnect],
      [x.connect, x.submit()],
      [x.answer],
      [x.submit()],
      [x.answer],
    ],
    outcomes: ["outcome-unknown closed", "remote", "success"],
    met: ["overload orphaned-per-identity", "a connection after another"],
  },
  "a handler running on another connection holds back a CALL": {
    handlers: { maxOrphanedPerIdentity: 1 },
    does: (x) => [[x.submit(), x.connect, x.submit()], [x.answer]],
    outcomes: ["success", "remote"],
    met: ["overload orphaned-per-identity", "connections at once"],
  },
  "a handler running under another identity does not hold back a CALL": {
    handlers: { maxOrphanedPerIdentity: 1 },
    does: (x) => [
      [x.submit(), x.connectOther, x.submit()],
      [x.answer, x.answer],
    ],
    outcomes: ["success", "success"],
    met: ["a handler run past the bound of another identity", "connections at once"],
  },
  "a handler that outlived a connection of another identity holds back a CALL": {
    handlers: { maxOrphaned: 1 },
    does: (x) => [
      [x.submit()],
      [x.disconnect],
      [x.connectOther, x.submit()],
      [x.answer],
      [x.submit()],
      [x.answer],
    ],
    outcomes: ["outcome-unknown closed", "remote", "success"],
    met: ["overload orphaned", "overload orphaned of another identity"],
  },
};

const scenarioOf = (side: Role, { does, stutter = false, handlers }: Retained): Scenario => ({
  stutter,
  handlers: { ...UNBOUNDED, ...handlers },
  bursts: does(actionsOf(side)).map((actions) => ({ actions, thenMs: 5 })),
  elapse: true,
});

describe.each(
  editions.flatMap((version) => (["station", "csms"] as const).map((side) => [version, side])),
)("retained on %s from a %s", (givenVersion, givenSide) => {
  it.each(Object.entries(retained))("%s", async (_, given) => {
    const scenario = scenarioOf(givenSide as Role, given);
    const { outcomes, met } = await play(givenVersion as Edition, scenario);
    expect(outcomes).toEqual(given.outcomes);
    expect([...met]).toEqual(expect.arrayContaining([...(given.met ?? [])]));
  });
});
