// Sessions under load, through the public API, in virtual time. How long a test
// runs does not decide whether it passes.
import { describe, expect, it } from "vite-plus/test";
import { onEvent, onSend, send, submit } from "../src/index.js";
import type { Operation, Result, Role, SessionEvent } from "../src/index.js";
import { createVirtualTime } from "../src/testing/index.js";
import type { MemoryFrame } from "../src/transports/memory.js";
import { connect, editions, peerOf, watchRejections } from "./rpc-integration-pair.js";
import type { Edition } from "./rpc-integration-pair.js";
import { openPeer, untyped } from "./session-peer.js";

watchRejections();

const roles = ["station", "csms"] as const;
const request = (data: string) => ({ vendorId: "Stress", data });
const response = (data: string) => ({ status: "Accepted", data: `re ${data}` });
const replied = (data: string) => ({ ok: true, value: response(data) });
const failed = (error: object) => ({ ok: false, error });
const late = (messageId: string) => ({
  type: "late-response",
  messageType: 3,
  messageId,
  action: "DataTransfer",
  reply: "late",
});

type Received = { readonly data: string };

/** The frames of one side may overtake each other. The delays depend on nothing else. */
const jitter = ({ from, index }: MemoryFrame) =>
  ({ kind: "delay", ms: (index * 7) % (from === "station" ? 11 : 5) }) as const;

/**
 * Reads the texts of a connection in the order they were written: each reply is
 * that of the only CALL its receiver awaits, so that no side ever awaits two.
 */
function readWire(frames: readonly MemoryFrame[]) {
  const awaited: Partial<Record<Role, string>> = {};
  const read = { calls: 0, crossed: 0, repliesMeanwhile: 0 };
  for (const { from, raw } of frames) {
    const [type, messageId] = JSON.parse(raw) as [number, string];
    const own = awaited[from];
    const other = awaited[peerOf[from]];
    if (type === 2) {
      if (own !== undefined) throw new Error(`${from} wrote ${raw} while it awaited ${own}`);
      awaited[from] = messageId;
      read.calls += 1;
      if (other !== undefined) read.crossed += 1;
    } else if (type === 3) {
      if (other !== messageId) throw new Error(`${from} wrote ${raw}, not the reply to ${other}`);
      delete awaited[peerOf[from]];
      if (own !== undefined) read.repliesMeanwhile += 1;
    }
  }
  expect(awaited).toEqual({});
  return read;
}

const WORKERS = 16;
const ROUNDS = 32;

/**
 * Vitest timeout of one test of a connection with much traffic, in milliseconds.
 * Each takes under 0.2 s alone and under 0.6 s inside a full run on an idle
 * machine, but up to 10 s inside five full runs at once beside 48 CPU hogs on
 * 12 cores (#232), past the default of 5 s. Their cost is the session itself,
 * under virtual time, with the whole load this file keeps. It fails the test
 * and never shortens a run.
 */
const STRESS_TIMEOUT = 30_000;

describe.each(editions)("a connection of OCPP %s with much traffic", (version) => {
  const settles = `settles each of its ${4 * WORKERS * ROUNDS} CALLs, those of its handlers included`;
  it(settles, { timeout: STRESS_TIMEOUT }, async () => {
    const pair = connect(version, undefined, {}, jitter);
    const { time } = pair;
    const handled: string[] = [];
    const submitted: Promise<readonly [string, Result<unknown, unknown>]>[] = [];
    const ids: string[] = [];
    const submitData = (role: Role, data: string) => {
      const { messageId, outcome } = pair[role].submit("DataTransfer", request(data));
      ids.push(messageId);
      submitted.push(outcome.then((result) => [data, result] as const));
      return outcome;
    };
    // A CALL that is a "root" has its handler call its peer back before it answers.
    const backs = new Map<string, Promise<unknown>>();
    for (const role of roles) {
      pair[role].handle("DataTransfer", async ({ data }: Received) => {
        handled.push(data);
        if (data.startsWith("root")) backs.set(data, submitData(role, `back of ${data}`));
        const ms = handled.length % 4;
        if (ms > 0) await new Promise<void>((done) => time.scheduler.schedule(ms, done));
        return response(data);
      });
    }

    const streams: number[] = [];
    const sends: unknown[] = [];
    const sendStream = (id: number) => {
      const data = [{ t: 0, v: "1" }];
      const payload = { id, pending: 0, basetime: "2026-01-01T00:00:00Z", data };
      sends.push(untyped(send, pair.station.session, "NotifyPeriodicEventStream", payload));
    };
    if (version === "2.1") {
      const receive = ({ id }: { readonly id: number }) => void streams.push(id);
      untyped(onSend, pair.csms.session, "NotifyPeriodicEventStream", receive);
    }

    let finished = 0;
    const work = async (role: Role, worker: number) => {
      for (let round = 0; round < ROUNDS; round += 1) {
        const data = `root of ${role} ${worker}.${round}`;
        if (version === "2.1" && role === "station") sendStream(worker * ROUNDS + round);
        await submitData(role, data);
        // So that the CALLs that wait on a side stay within its bound of 64.
        await backs.get(data);
      }
      finished += 1;
    };
    for (const role of roles) {
      for (let worker = 0; worker < WORKERS; worker += 1) void work(role, worker);
    }
    const calls = 4 * WORKERS * ROUNDS;
    // 20 ms or less for the exchange of one CALL.
    await time.advance((calls / 2) * 20);

    expect(finished).toBe(2 * WORKERS);
    const outcomes = await Promise.all(submitted);
    expect(outcomes).toHaveLength(calls);
    for (const [data, result] of outcomes) expect(result).toEqual(replied(data));
    // Each of them once, whatever the order.
    expect(new Set(handled).size).toBe(calls);
    expect(handled).toHaveLength(calls);
    expect(new Set(ids).size).toBe(calls);
    expect([...pair.station.faults(), ...pair.csms.faults()]).toEqual([]);
    expect(time.pending).toBe(0);
    const wire = readWire(pair.frames);
    expect(wire.calls).toBe(calls);
    expect(wire.crossed).toBeGreaterThan(calls / 10);
    expect(wire.repliesMeanwhile).toBeGreaterThan(calls / 10);
    const sentStreams = version === "2.1" ? WORKERS * ROUNDS : 0;
    expect(await Promise.all(sends)).toEqual(
      Array.from({ length: sentStreams }, () => expect.objectContaining({ ok: true })),
    );
    expect(streams.toSorted((a, b) => a - b)).toEqual(Array.from(sends, (_, index) => index));
  });

  const BURST = 1_000;
  const encoder = new TextEncoder();
  const sizeOf = (data: string) =>
    encoder.encode(
      JSON.stringify([2, "00000000-0000-0000-0000-000000000000", "DataTransfer", request(data)]),
    ).length;
  /** The largest text of the burst. */
  const largest = sizeOf("é".repeat(120));

  const refuses = "refuses just what is beyond its bound of %s in a burst";
  it.each([
    ["messages", { maxMessages: 64, maxBytes: 2 ** 20 }],
    ["bytes", { maxMessages: 2 * BURST, maxBytes: 2 ** 14 }],
  ] as const)(refuses, { timeout: STRESS_TIMEOUT }, async (bound, limits) => {
    /** What one side submitted, and what becomes of it. */
    const createSide = (role: Role) => {
      const live = new Set<Operation<unknown>>();
      /**
       * The operations that may still be queued, in the order of submission, and
       * the totals of what they hold. An operation never returns to "queued", and
       * the queue lets them out in that order: one let out of the middle is still
       * counted, which only fails the test.
       */
      const queue: { readonly operation: Operation<unknown>; readonly size: number }[] = [];
      let head = 0;
      const waiting = { messages: 0, bytes: 0 };
      /** What waits, by the states of the operations. */
      const load = () => {
        let next = queue[head];
        while (next !== undefined && next.operation.state !== "queued") {
          waiting.messages -= 1;
          waiting.bytes -= next.size;
          head += 1;
          next = queue[head];
        }
        return { ...waiting };
      };
      const hasRoom = (size: number) => {
        const { messages, bytes } = load();
        return messages < limits.maxMessages && bytes + size <= limits.maxBytes;
      };
      const accepted: string[] = [];
      const outcomes: Promise<void>[] = [];
      let count = 0;
      let refused = 0;
      let again = 100;
      const submitOne = (): void => {
        const data = `${role} ${count} ${"é".repeat((count * 37) % 120)}`;
        count += 1;
        const size = sizeOf(data);
        const accepts = hasRoom(size) ? "queued" : "failed";
        const expected = live.size === 0 ? "writing" : accepts;
        const operation = pair[role].submit("DataTransfer", request(data));
        expect(operation.state).toBe(expected);
        if (expected === "failed") {
          refused += 1;
          const full = failed({ kind: "queue-full" });
          outcomes.push(operation.outcome.then((result) => expect(result).toEqual(full)));
          return;
        }
        accepted.push(data);
        live.add(operation);
        if (expected === "queued") {
          queue.push({ operation, size });
          waiting.messages += 1;
          waiting.bytes += size;
        }
        outcomes.push(
          operation.outcome.then((result) => {
            live.delete(operation);
            expect(result).toEqual(replied(data));
            // Keeps the queue full for a while: more than the room just made.
            if (again > 0) {
              again -= 1;
              for (let extra = 0; extra < 3; extra += 1) submitOne();
            }
          }),
        );
      };
      return { submitOne, load, hasRoom, accepted, outcomes, live, refused: () => refused };
    };

    const handled: Record<Role, string[]> = { station: [], csms: [] };
    const handledAt = new Map<string, number>();
    const violations: string[] = [];
    let repliesWhileFull = 0;
    const pair = connect(version, undefined, { station: { limits }, csms: { limits } }, (frame) => {
      for (const role of roles) {
        const { messages, bytes } = sides[role].load();
        if (messages > limits.maxMessages || bytes > limits.maxBytes) {
          violations.push(`${messages} messages and ${bytes} bytes of ${role} wait`);
        }
      }
      const [type, , payload] = JSON.parse(frame.raw) as [number, string, Received];
      if (type === 3) {
        // It leaves in the instant its handler answers, whatever waits.
        if (handledAt.get(payload.data) !== pair.time.clock.now()) {
          violations.push(`${frame.raw} waited`);
        }
        if (!sides[frame.from].hasRoom(largest)) repliesWhileFull += 1;
      }
      return jitter(frame);
    });
    const { time } = pair;
    const sides = { station: createSide("station"), csms: createSide("csms") };
    for (const role of roles) {
      pair[role].handle("DataTransfer", ({ data }: Received) => {
        handled[peerOf[role]].push(data);
        handledAt.set(`re ${data}`, time.clock.now());
        return response(data);
      });
    }
    for (let index = 0; index < BURST; index += 1) {
      for (const role of roles) sides[role].submitOne();
    }
    const atOnce = roles.map((role) => sides[role].refused());
    for (const role of roles) {
      const { accepted, refused, hasRoom } = sides[role];
      expect(accepted.length + refused()).toBe(BURST);
      expect(hasRoom(largest)).toBe(false);
      if (limits.maxMessages < BURST) expect(accepted).toHaveLength(1 + limits.maxMessages);
    }
    // Less than the 30 s after which a CALL that waits gives up.
    await time.advance(29_000);

    for (const [index, role] of roles.entries()) {
      const { accepted, outcomes, live, refused } = sides[role];
      await Promise.all(outcomes);
      expect(live.size).toBe(0);
      expect(refused()).toBeGreaterThan(atOnce[index]! + 100);
      // In the order of submission, and nothing of what was refused.
      expect(handled[role]).toEqual(accepted);
    }
    expect(violations).toEqual([]);
    expect(repliesWhileFull).toBeGreaterThan(100);
    expect(readWire(pair.frames).calls).toBe(handled.station.length + handled.csms.length);
    for (const role of roles) {
      const faults = pair[role].faults();
      // Each CALL refused, and nothing else, is told, with the bound that refused it.
      const told = { type: "queue-full", messageType: 2, action: "DataTransfer", bound };
      expect(faults).toEqual(
        Array.from({ length: sides[role].refused() }, () => ({
          ...told,
          messageId: expect.any(String),
        })),
      );
    }
    expect(time.pending).toBe(0);
  });
});

describe.each(editions)("handlers of OCPP %s that await a CALL of their own", (version) => {
  /** Each side calls its peer, whose handler calls back and awaits that before it answers. */
  async function nested(callers: readonly Role[], deadlines: { readonly queueMs: number }) {
    // The handlers outlive the deadlines of the CALLs.
    const settings = { deadlines, handlers: { deadlineMs: null } };
    const pair = connect(version, undefined, { station: settings, csms: settings });
    const backs: Operation<unknown>[] = [];
    for (const role of roles) {
      pair[role].handle("DataTransfer", async ({ data }: Received) => {
        if (data !== "root") return response(data);
        const operation = pair[role].submit("DataTransfer", request(`back of ${role}`));
        backs.push(operation);
        await operation.outcome;
        return response(data);
      });
    }
    const roots = callers.map((role) => pair[role].submit("DataTransfer", request("root")));
    await pair.time.advance(0);
    return { ...pair, roots, backs };
  }

  it("answer once it has settled, when nothing is ahead of it", async () => {
    const { roots, backs, time } = await nested(["station"], { queueMs: 10_000 });
    expect(await roots[0]!.outcome).toEqual(replied("root"));
    expect(await backs[0]!.outcome).toEqual(replied("back of csms"));
    expect(time.pending).toBe(0);
  });

  // Both at once, each CALL waits behind the one whose reply depends on it. Nothing
  // but a deadline ends that: the first one to elapse does, on one side.
  it("give it up at the first queue deadline, which lets all the rest end", async () => {
    const { roots, backs, time, station, csms, frames } = await nested(roles, { queueMs: 10_000 });
    await time.advance(9_999);
    const states = [...roots, ...backs].map(({ state }) => state);
    expect(states).toEqual(["awaiting-response", "awaiting-response", "queued", "queued"]);
    await time.advance(1);
    expect(await Promise.all(backs.map(({ outcome }) => outcome))).toEqual([
      failed({ kind: "deadline", deadline: "queue" }),
      replied("back of station"),
    ]);
    const outcomes = await Promise.all(roots.map(({ outcome }) => outcome));
    expect(outcomes).toEqual([replied("root"), replied("root")]);
    expect([...station.faults(), ...csms.faults(), time.pending]).toEqual([0]);
    expect(readWire(frames).calls).toBe(3);
  });

  it("have it sent at the first response deadline, which lets all the rest end", async () => {
    const { roots, backs, time, station, csms } = await nested(roles, { queueMs: 60_000 });
    await time.advance(30_000);
    expect(await Promise.all(roots.map(({ outcome }) => outcome))).toEqual([
      failed({ kind: "outcome-unknown", reason: "response-deadline" }),
      replied("root"),
    ]);
    expect(await Promise.all(backs.map(({ outcome }) => outcome))).toEqual([
      replied("back of csms"),
      replied("back of station"),
    ]);
    // The handler of the CALL that timed out answers it after all.
    expect(station.faults()).toEqual([late(roots[0]!.messageId)]);
    expect([...csms.faults(), time.pending]).toEqual([0]);
  });
});

describe.each(
  editions.flatMap((version) => roles.map((role) => [version, role] as [Edition, Role])),
)("a flood of CALLs that a session of OCPP %s refuses (%s)", (version, role) => {
  it("leaves no more than the bound of the CALLs that each of its replies has submitted", async () => {
    const time = createVirtualTime();
    const REFUSED = 500;
    let count = 0;
    const sent: unknown[] = [];
    const refuse = () => listener.message(JSON.stringify([2, `r-${count++}`, "Nothing", {}]));
    const write = async (raw: string) => {
      const [type, messageId, , payload] = JSON.parse(raw) as [number, string, unknown, Received];
      if (type === 2) {
        sent.push(payload.data);
        listener.message(JSON.stringify([3, messageId, response(payload.data)]));
      } else if (count < REFUSED) refuse();
    };
    const { session, listener } = openPeer(version, role, write, { scheduler: time.scheduler });
    const operations: Operation<unknown>[] = [];
    const states: string[] = [];
    untyped(onEvent, session, "frame", (event: SessionEvent & { readonly type: "frame" }) => {
      if (event.direction === "incoming" || event.messageType === 2) return;
      const data = `${operations.length}`;
      const operation = untyped(submit, session, "DataTransfer", request(data));
      operations.push(operation as Operation<unknown>);
      states.push(operations.at(-1)!.state);
    });
    // One more waits behind each reply: no CALL starts before the last one.
    refuse();
    refuse();
    await time.advance(0);
    expect(states).toEqual(
      Array.from({ length: REFUSED }, (_, index) => (index < 64 ? "queued" : "failed")),
    );
    const outcomes = await Promise.all(operations.map(({ outcome }) => outcome));
    expect(outcomes).toEqual(
      Array.from(states, (_, index) =>
        index < 64 ? replied(`${index}`) : failed({ kind: "queue-full" }),
      ),
    );
    expect(sent).toEqual(Array.from({ length: 64 }, (_, index) => `${index}`));
    expect(time.pending).toBe(0);
  });

  it("over writes that never end leaves no more than the bound waiting", async () => {
    const time = createVirtualTime();
    const raws: string[] = [];
    const write = (raw: string) => {
      raws.push(raw);
      return new Promise<void>(() => {});
    };
    const { session, listener } = openPeer(version, role, write, { scheduler: time.scheduler });
    const unanswered: string[] = [];
    untyped(onEvent, session, "write-failure", ({ messageId }: { readonly messageId: string }) => {
      unanswered.push(messageId);
    });
    // One text in the hands of the transport, and the 64 replies that wait.
    const kept = 65;
    let count = 0;
    for (const upTo of [100, 1_000, 4_000]) {
      for (; count < upTo; count += 1) {
        // An unknown action, and on 2.x a malformed CALL: both get a reply.
        const action = version !== "1.6" && count % 2 === 1 ? 7 : "Nothing";
        listener.message(JSON.stringify([2, `${count}`, action, {}]));
      }
      await time.advance(0);
      expect(raws).toHaveLength(1);
      expect(unanswered).toHaveLength(upTo - kept);
      // What is kept of them: one deadline each.
      expect(time.pending).toBe(kept);
    }
    await time.advance(10_000);
    expect(raws).toHaveLength(1);
    // Every one is reported, the one that was being written included, once.
    expect(new Set(unanswered).size).toBe(count);
    expect(unanswered).toHaveLength(count);
    expect(time.pending).toBe(0);
  });
});
