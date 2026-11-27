// Successive and overlapping connections of the same endpoints, over memory links.
import { describe, expect, it } from "vite-plus/test";
import { createCsms, createStation, onCall, onEvent, send, submit } from "../src/index.js";
import type { IdGenerator, Operation, Role } from "../src/index.js";
import { createSeededIds, createVirtualTime } from "../src/testing/index.js";
import { connectMemory, createMemoryLink } from "../src/transports/memory.js";
import type { MemoryDelivery, MemoryFrame } from "../src/transports/memory.js";
import { deferred, editions, peerOf, watchRejections } from "./rpc-integration-pair.js";
import type { Edition } from "./rpc-integration-pair.js";
import { offer16, offer201, offer21, reported, untyped, unwrap } from "./session-peer.js";

watchRejections();

const offers = { "1.6": offer16, "2.0.1": offer201, "2.1": offer21 };
const cause = new Error("cable cut");
const failed = (error: object) => ({ ok: false, error });
const closed = failed({ kind: "closed", cause });
const unknown = failed({ kind: "outcome-unknown", reason: "closed", cause });
const response = (data: string) => ({ status: "Accepted", data });
const replied = (data: string) => ({ ok: true, value: response(data) });
const stream = { id: 0, pending: 0, basetime: "2026-01-01T00:00:00Z", data: [{ t: 0, v: "1" }] };

/** Gives these ids, then one of them for ever. */
function scriptedIds(...given: readonly string[]): IdGenerator & { script: string[] } {
  const script = [...given];
  return { script, next: () => (script.length > 1 ? script.shift()! : script[0]!) };
}

type Intercept = (frame: MemoryFrame) => MemoryDelivery;

/**
 * Two endpoints that connect as often as they are told. `side` transfers data to
 * its peer, which hears nothing of it: the test writes the replies itself.
 */
function reconnecting(version: Edition, side: Role, ids: IdGenerator = createSeededIds(1)) {
  const time = createVirtualTime();
  const peer = peerOf[side];
  // The ids of the connections come apart: `ids` gives those of the messages alone.
  let connecting = false;
  let connections = 0;
  const messageIds: IdGenerator = {
    next: () => (connecting ? `connection-${++connections}` : ids.next()),
  };
  const options = (role: Role) => ({
    offers: [offers[version]] as const,
    clock: time.clock,
    scheduler: time.scheduler,
    ids: role === side ? messageIds : createSeededIds(2),
  });
  const station = createStation(options("station"));
  const csms = createCsms(options("csms"));
  const deaf: Intercept = ({ from }) => ({ kind: from === side ? "drop" : "deliver" });

  function connect(identity?: string, intercept = deaf) {
    const frames: MemoryFrame[] = [];
    const link = createMemoryLink({
      scheduler: time.scheduler,
      intercept: (frame) => {
        frames.push(frame);
        return intercept(frame);
      },
    });
    connecting = true;
    let opened;
    try {
      opened = connectMemory(station, csms, { link, ...(identity !== undefined && { identity }) });
    } finally {
      connecting = false;
    }
    const sessions = unwrap(opened);
    const ends = { station: end("station"), csms: end("csms") };
    function end(role: Role) {
      const session = sessions[role];
      const events: ReturnType<typeof reported>[] = [];
      for (const type of ["late-response", "write-failure", "handler-error"] as const) {
        onEvent(session, type, (event) => void events.push(reported(event)));
      }
      return {
        events,
        session,
        /** The texts this side wrote. */
        texts: () => frames.filter(({ from }) => from === role).map(({ raw }) => raw),
        submit: (data: string) =>
          untyped(
            submit,
            session,
            "DataTransfer",
            { vendorId: "Again", data },
            {
              deadlines: { queueMs: null },
            },
          ) as Operation<unknown>,
        /** Has this side receive a reply. */
        receive: async (messageId: string, data: string) => {
          await link[peerOf[role]].write(JSON.stringify([3, messageId, response(data)]));
          await time.advance(0);
        },
        /** Has this side receive a CALLERROR. */
        fail: async (messageId: string) => {
          await link[peerOf[role]].write(JSON.stringify([4, messageId, "GenericError", "", {}]));
          await time.advance(0);
        },
      };
    }
    return {
      link,
      ...ends[side],
      other: ends[peer],
      disconnect: async () => {
        link.disconnect(cause);
        // The sessions are told from a microtask.
        await Promise.resolve();
      },
    };
  }
  return { time, connect, settle: () => time.advance(0) };
}

const late = (messageId: string, reply: "late" | "duplicate" | "unmatched", messageType = 3) => ({
  type: "late-response",
  messageType,
  messageId,
  ...(reply !== "unmatched" && { action: "DataTransfer" }),
  reply,
});
const idsOf = (texts: readonly string[]) =>
  texts.map((raw) => (JSON.parse(raw) as [number, string])[1]);

describe.each(
  editions.flatMap((version) => (["station", "csms"] as const).map((side) => [version, side])),
)("after a reconnection on %s, a %s", (givenVersion, givenSide) => {
  const version = givenVersion as Edition;
  const side = givenSide as Role;

  it("takes the replies to a CALL of the connection before as unmatched", async () => {
    const x = reconnecting(version, side);
    const before = x.connect();
    const old = before.submit("old");
    await x.settle();
    await before.disconnect();
    expect(await old.outcome).toEqual(unknown);
    const after = x.connect();
    await after.receive(old.messageId, "old");
    await after.fail(old.messageId);
    expect(after.events).toEqual([
      late(old.messageId, "unmatched"),
      late(old.messageId, "unmatched", 4),
    ]);
    expect([before.events, after.other.events]).toEqual([[], []]);
    expect(old.state).toBe("outcome-unknown");
    expect(x.time.pending).toBe(0);
  });

  it("settles its own CALLs while those replies arrive", async () => {
    const x = reconnecting(version, side);
    const before = x.connect();
    const old = before.submit("old");
    const waiting = before.submit("waiting");
    await x.settle();
    await before.disconnect();
    expect(await waiting.outcome).toEqual(closed);
    const after = x.connect();
    const [first, second] = [after.submit("first"), after.submit("second")];
    await x.settle();
    await after.receive(old.messageId, "old");
    await after.receive(old.messageId, "old");
    // Never written: its id is not one that a reply can have.
    await after.receive(waiting.messageId, "waiting");
    expect([first.state, second.state]).toEqual(["awaiting-response", "queued"]);
    await after.receive(first.messageId, "first");
    await after.receive(old.messageId, "old");
    expect([first.state, second.state]).toEqual(["completed", "awaiting-response"]);
    await after.receive(second.messageId, "second");
    expect([await first.outcome, await second.outcome]).toEqual([
      replied("first"),
      replied("second"),
    ]);
    expect(after.events).toEqual([
      late(old.messageId, "unmatched"),
      late(old.messageId, "unmatched"),
      late(waiting.messageId, "unmatched"),
      late(old.messageId, "unmatched"),
    ]);
    expect(x.time.pending).toBe(0);
  });

  it("takes the next id of a generator that gives one of before", async () => {
    const x = reconnecting(version, side, scriptedIds("a", "a", "a", "b"));
    const before = x.connect();
    before.submit("old");
    await x.settle();
    await before.disconnect();
    const after = x.connect();
    const operation = after.submit("new");
    await x.settle();
    expect(operation.messageId).toBe("b");
    expect([idsOf(before.texts()), idsOf(after.texts())]).toEqual([["a"], ["b"]]);
    await after.receive("b", "new");
    expect(await operation.outcome).toEqual(replied("new"));
  });

  it("sends nothing while its generator only gives ids of before", async () => {
    const ids = scriptedIds("a");
    const x = reconnecting(version, side, ids);
    const before = x.connect();
    before.submit("old");
    await x.settle();
    await before.disconnect();
    const after = x.connect();
    expect(() => after.submit("new")).toThrow("16 ids in a row");
    if (version === "2.1" && side === "station") {
      const sent = untyped(send, after.session, "NotifyPeriodicEventStream", stream);
      await expect(sent).rejects.toThrow("16 ids in a row");
    }
    await x.settle();
    expect([after.texts(), x.time.pending]).toEqual([[], 0]);
    ids.script.splice(0, 1, "b");
    const operation = after.submit("new");
    await x.settle();
    await after.receive("b", "new");
    expect(await operation.outcome).toEqual(replied("new"));
    expect(idsOf(after.texts())).toEqual(["b"]);
  });

  it("writes nothing of before", async () => {
    const x = reconnecting(version, side);
    const before = x.connect();
    const answer = deferred();
    untyped(onCall, before.session, "DataTransfer", () => answer.promise);
    const operations = ["canceled", "queued", "queued too"].map(before.submit);
    const incoming = before.other.submit("theirs");
    await x.settle();
    operations[0]!.cancel("bored");
    await before.disconnect();
    const after = x.connect();
    answer.resolve(response("theirs"));
    await x.time.advance(120_000);
    expect([after.texts(), after.other.texts()]).toEqual([[], []]);
    const next = after.submit("new");
    await x.settle();
    const [text, ...rest] = after.texts();
    expect(rest).toEqual([]);
    expect(JSON.parse(text!)).toEqual([
      2,
      next.messageId,
      "DataTransfer",
      { vendorId: "Again", data: "new" },
    ]);
    expect(before.texts()).toHaveLength(1);
    expect(before.texts()).not.toContain(text);
    expect(before.events).toEqual([]);
    expect(await incoming.outcome).toEqual(unknown);
    const ended = await Promise.all(operations.map(({ outcome }) => outcome));
    const canceled = { kind: "outcome-unknown", reason: "canceled", cause: "bored" };
    expect(ended).toEqual([failed(canceled), closed, closed]);
    await after.disconnect();
    expect(x.time.pending).toBe(0);
  });

  // The generator must not repeat an id: the history only catches a repeat within its 256 ids.
  it.each([
    [255, "b"],
    [256, "a"],
  ] as const)("after %i other ids, sends a repeated id as %s", async (count, expected) => {
    const others = Array.from({ length: count }, (_, index) => `other-${index}`);
    const x = reconnecting(version, side, scriptedIds("a", ...others, "a", "b"));
    const before = x.connect();
    const first = before.submit("first");
    await x.settle();
    await before.receive("a", "first");
    expect(await first.outcome).toEqual(replied("first"));
    await before.disconnect();
    const after = x.connect();
    for (const id of others) {
      const operation = after.submit(id);
      await x.settle();
      await after.receive(id, id);
      expect(await operation.outcome).toEqual(replied(id));
    }
    const repeated = after.submit("again");
    await x.settle();
    expect(repeated.messageId).toBe(expected);
    expect(idsOf(after.texts()).at(-1)).toBe(expected);
    await after.receive(expected, "again");
    expect(await repeated.outcome).toEqual(replied("again"));
    await after.disconnect();
  });

  // The exchanges of a connection remember 256 CALLs.
  it.each([
    [255, "late"],
    [256, "unmatched"],
  ] as const)(
    "takes a late reply after %i other CALLs of its connection as %s",
    async (count, reply) => {
      const x = reconnecting(version, side);
      const after = x.connect();
      const old = after.submit("old");
      await x.time.advance(30_000);
      expect(await old.outcome).toEqual(
        failed({ kind: "outcome-unknown", reason: "response-deadline" }),
      );
      for (let index = 1; index < count; index += 1) {
        const { messageId, state } = after.submit("next");
        expect(state).toBe("writing");
        await after.receive(messageId, "next");
      }
      const [last, queued] = [after.submit("last"), after.submit("queued")];
      await x.settle();
      await after.receive(old.messageId, "old");
      expect(after.events).toEqual([late(old.messageId, reply)]);
      expect([old.state, last.state, queued.state]).toEqual([
        "outcome-unknown",
        "awaiting-response",
        "queued",
      ]);
      await after.receive(last.messageId, "last");
      expect(await last.outcome).toEqual(replied("last"));
      await after.disconnect();
      expect(x.time.pending).toBe(0);
    },
  );

  it("stays closed on the connection before", async () => {
    const x = reconnecting(version, side);
    const before = x.connect();
    await before.disconnect();
    const after = x.connect();
    const ended = [before.submit("one"), before.other.submit("two")];
    await x.settle();
    expect(await Promise.all(ended.map(({ outcome }) => outcome))).toEqual([closed, closed]);
    expect([before.texts(), after.texts(), after.other.texts()]).toEqual([[], [], []]);
    const operation = after.submit("new");
    await x.settle();
    await after.receive(operation.messageId, "new");
    expect(await operation.outcome).toEqual(replied("new"));
    expect(await before.submit("three").outcome).toEqual(closed);
  });

  it("left no timer on the connection before", async () => {
    const x = reconnecting(version, side);
    // What the two sides write never arrives, or arrives later.
    const before = x.connect(undefined, ({ from }) =>
      from === side ? { kind: "drop" } : { kind: "delay", ms: 60_000 },
    );
    untyped(onCall, before.session, "DataTransfer", () => deferred().promise);
    const canceled = before.submit("canceled");
    const operations = [before, before, before.other, before.other].map((end) => end.submit("x"));
    await x.settle();
    canceled.cancel();
    expect(x.time.pending).toBeGreaterThan(0);
    await before.disconnect();
    expect(x.time.pending).toBe(0);
    expect(operations.map(({ state }) => state)).toEqual([
      "failed",
      "failed",
      "outcome-unknown",
      "failed",
    ]);
  });
});

describe.each(
  editions.flatMap((version) => (["station", "csms"] as const).map((side) => [version, side])),
)("with two connections at once on %s, a %s", (givenVersion, givenSide) => {
  const version = givenVersion as Edition;
  const side = givenSide as Role;

  it.each([
    ["CALLRESULT", 3],
    ["CALLERROR", 4],
  ] as const)(
    "takes a %s to a CALL of the other connection as unmatched",
    async (_, messageType) => {
      const x = reconnecting(version, side);
      const [first, second] = [x.connect(), x.connect()];
      const old = first.submit("old");
      await x.settle();
      const reply = messageType === 3 ? second.receive : second.fail;
      await reply(old.messageId, "old");
      await reply(old.messageId, "old");
      expect(second.events).toEqual([
        late(old.messageId, "unmatched", messageType),
        late(old.messageId, "unmatched", messageType),
      ]);
      expect(old.state).toBe("awaiting-response");
      // Its own connection still has the exchange.
      await first.receive(old.messageId, "old");
      await first.receive(old.messageId, "old");
      expect(await old.outcome).toEqual(replied("old"));
      expect(first.events).toEqual([late(old.messageId, "duplicate")]);
      const next = second.submit("next");
      await x.settle();
      expect(next.messageId).not.toBe(old.messageId);
      await second.receive(next.messageId, "next");
      expect(await next.outcome).toEqual(replied("next"));
      expect(x.time.pending).toBe(0);
    },
  );

  it("writes an id that was queued on both of them once", async () => {
    const x = reconnecting(version, side, scriptedIds("a", "x", "b", "x", "c"));
    const [first, second] = [x.connect(), x.connect()];
    const onFirst = [first.submit("a"), first.submit("x1")];
    const onSecond = [second.submit("b"), second.submit("x2"), second.submit("c")];
    expect([...onFirst, ...onSecond].map(({ messageId }) => messageId)).toEqual([..."axbxc"]);
    await first.receive("a", "a");
    expect(onFirst[1]!.state).toBe("awaiting-response");
    await second.receive("b", "b");
    expect(onSecond.map(({ state }) => state)).toEqual([
      "completed",
      "failed",
      "awaiting-response",
    ]);
    const taken = { kind: "transport", cause: expect.any(Error) as Error };
    expect(await onSecond[1]!.outcome).toEqual(failed(taken));
    await first.receive("x", "x1");
    await second.receive("c", "c");
    expect(await onFirst[1]!.outcome).toEqual(replied("x1"));
    expect(await onSecond[2]!.outcome).toEqual(replied("c"));
    expect([idsOf(first.texts()), idsOf(second.texts())]).toEqual([
      ["a", "x"],
      ["b", "c"],
    ]);
    expect([first.events, second.events, x.time.pending]).toEqual([[], [], 0]);
  });

  it("may give two station identities the same id", async () => {
    const x = reconnecting(version, side, scriptedIds("a", "a", "b"));
    const [first, second] = [x.connect("one"), x.connect("two")];
    const operations = [first.submit("1"), second.submit("2")];
    await x.settle();
    expect(operations.map(({ messageId }) => messageId)).toEqual(["a", "a"]);
    await second.receive("a", "2");
    await first.disconnect();
    expect(await operations[1]!.outcome).toEqual(replied("2"));
    expect(await operations[0]!.outcome).toEqual(unknown);
    // The next connection of one has no exchange of it, two remembers its reply.
    const again = x.connect("one");
    await again.receive("a", "1");
    await second.receive("a", "2");
    expect([again.events, second.events]).toEqual([
      [late("a", "unmatched")],
      [late("a", "duplicate")],
    ]);
    // A third one was never given it, not even under the name of a property.
    const third = x.connect("constructor");
    await third.receive("a", "3");
    expect(third.events).toEqual([late("a", "unmatched")]);
  });

  it("knows nothing of the ids that its peer gives", async () => {
    const x = reconnecting(version, side, scriptedIds("a", "b"));
    const before = x.connect();
    const ours = before.submit("ours");
    const theirs = before.other.submit("theirs");
    await x.settle();
    await before.disconnect();
    const after = x.connect(undefined, () => ({ kind: "deliver" }));
    await after.receive(theirs.messageId, "theirs");
    await after.other.receive(ours.messageId, "ours");
    expect(after.events).toEqual([late(theirs.messageId, "unmatched")]);
    expect(after.other.events).toEqual([late(ours.messageId, "unmatched")]);
  });
});

it.each(editions)("gives the two endpoints of a link the same id on %s", async (version) => {
  const time = createVirtualTime();
  const options = () => ({
    offers: [offers[version]] as const,
    clock: time.clock,
    scheduler: time.scheduler,
    // Each endpoint takes the id of its connection first.
    ids: scriptedIds("connection", "a", "b"),
  });
  const link = createMemoryLink();
  const sessions = unwrap(connectMemory(createStation(options()), createCsms(options()), { link }));
  const ends = [sessions.station, sessions.csms];
  for (const session of ends) {
    untyped(onCall, session, "DataTransfer", () => response(session.role));
  }
  const operations = ends.map(
    (session) =>
      untyped(submit, session, "DataTransfer", { vendorId: "Again" }) as Operation<unknown>,
  );
  await time.advance(0);
  expect(operations.map(({ messageId }) => messageId)).toEqual(["a", "a"]);
  const outcomes = await Promise.all(operations.map(({ outcome }) => outcome));
  expect(outcomes).toEqual([replied("csms"), replied("station")]);
  expect(time.pending).toBe(0);
});

// An endpoint keeps the histories of its connected identities, and of the last 1,024 disconnected.
describe("the histories of a CSMS", () => {
  /**
   * Has a connection of `first` send "a" and end, `open` other connections of it
   * last, from before or from after that end, then `count` other identities
   * connect and disconnect. Gives the id of a CALL on a new connection of `first`.
   */
  async function idAfter(count: number, open: "none" | "before" | "after" = "none") {
    const x = reconnecting("2.0.1", "csms", scriptedIds("a", "a", "b"));
    const first = x.connect("first");
    if (open === "before") x.connect("first");
    const old = first.submit("old");
    await x.settle();
    await first.receive("a", "old");
    expect(await old.outcome).toEqual(replied("old"));
    await first.disconnect();
    if (open === "after") x.connect("first");
    for (let index = 0; index < count; index += 1) {
      await x.connect(`other-${index}`).disconnect();
    }
    const again = x.connect("first");
    const operation = again.submit("new");
    await x.settle();
    await again.receive(operation.messageId, "new");
    expect(await operation.outcome).toEqual(replied("new"));
    return operation.messageId;
  }

  it.each([
    [1024, "b"],
    [1025, "a"],
  ] as const)("of %i disconnected identities, gives the first one %s", async (count, id) => {
    expect(await idAfter(count - 1)).toBe(id);
  });

  it("keeps the history of an identity while one of its connections lasts", async () => {
    expect(await idAfter(1025, "before")).toBe("b");
  });

  it("keeps the history of an identity that connected again", async () => {
    expect(await idAfter(1025, "after")).toBe("b");
  });

  it("evicts by last disconnection, not by first", async () => {
    const ids = scriptedIds("a");
    const x = reconnecting("2.0.1", "csms", ids);
    /** Has a new connection of `identity` send a CALL, end it, and gives its id. */
    async function idOf(identity: string, ...script: string[]) {
      ids.script.splice(0, ids.script.length, ...script);
      const connection = x.connect(identity);
      const operation = connection.submit("data");
      await x.settle();
      await connection.receive(operation.messageId, "data");
      expect(await operation.outcome).toEqual(replied("data"));
      await connection.disconnect();
      return operation.messageId;
    }
    expect(await idOf("A", "a")).toBe("a");
    expect(await idOf("B", "a")).toBe("a");
    await x.connect("A").disconnect();
    for (let index = 0; index < 1023; index += 1) {
      await x.connect(`other-${index}`).disconnect();
    }
    // A first: the disconnection of B would push A out.
    expect(await idOf("A", "a", "b")).toBe("b");
    expect(await idOf("B", "a", "b")).toBe("a");
  });
});
