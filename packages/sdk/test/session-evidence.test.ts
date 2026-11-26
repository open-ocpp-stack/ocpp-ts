// What the texts of a connection show of the rules on outgoing CALLs.
import { describe, expect, it } from "vite-plus/test";
import { createCsms, createStation, onCall, onEvent, submit } from "../src/index.js";
import type {
  CallOptions,
  Deadlines,
  Operation,
  RequestOf,
  Role,
  SessionEvent,
} from "../src/index.js";
import { createSeededIds, createVirtualTime } from "../src/testing/index.js";
import { connectMemory, createMemoryLink } from "../src/transports/memory.js";
import type { MemoryDelivery, MemoryFrame } from "../src/transports/memory.js";
import { at, deferred, editions, peerOf, watchRejections } from "./rpc-integration-pair.js";
import type { Deferred, Edition } from "./rpc-integration-pair.js";
import { offer16, offer201, offer21, openPeer, reported, untyped, unwrap } from "./session-peer.js";

watchRejections();

const roles = ["station", "csms"] as const;
const offers = { "1.6": offer16, "2.0.1": offer201, "2.1": offer21 };
const failed = (error: object) => ({ ok: false, error });
const unknown = (reason: string, rest: object = {}) =>
  failed({ kind: "outcome-unknown", reason, ...rest });

type Frame = readonly [type: number, messageId: string, third: unknown, payload?: unknown];

/** A station and a CSMS that connect as often as they are told, over one time. */
function endpoints(version: Edition, deadlines: Deadlines = {}) {
  const time = createVirtualTime();
  const options = (seed: number) => ({
    offers: [offers[version]] as const,
    clock: time.clock,
    scheduler: time.scheduler,
    ids: createSeededIds(seed),
    deadlines,
  });
  const station = createStation(options(1));
  const csms = createCsms(options(2));

  function open(delivery: (from: Role) => MemoryDelivery["kind"] = () => "deliver", id?: string) {
    const frames: MemoryFrame[] = [];
    const link = createMemoryLink({
      scheduler: time.scheduler,
      intercept: (frame) => {
        frames.push(frame);
        return { kind: delivery(frame.from) } as MemoryDelivery;
      },
    });
    const sessions = unwrap(
      connectMemory(station, csms, { link, ...(id !== undefined && { identity: id }) }),
    );
    const side = (role: Role) => {
      const session = sessions[role];
      const lateReplies: unknown[] = [];
      onEvent(session, "late-response", (event) => void lateReplies.push(reported(event)));
      const texts = () =>
        frames.filter(({ from }) => from === role).map(({ raw }) => JSON.parse(raw) as Frame);
      return {
        submit: (action: string, request: unknown, given?: CallOptions) =>
          untyped(submit, session, action, request, given) as Operation<unknown>,
        handle: (action: string, handler: (request: never) => unknown) =>
          untyped(onCall, session, action, handler),
        lateReplies,
        texts,
        /** The actions of the CALLs it wrote. */
        called: () => texts().flatMap(([type, , action]) => (type === 2 ? [action] : [])),
        /** Has this side receive a text. */
        receive: async (frame: Frame) => {
          await link[peerOf[role]].write(JSON.stringify(frame));
          await time.advance(0);
        },
      };
    };
    return { link, station: side("station"), csms: side("csms") };
  }
  return { time, open };
}

type Connection = ReturnType<ReturnType<typeof endpoints>["open"]>;

const request = (data: string) => ({ vendorId: "Evidence", data });
const response = (data: string) => ({ status: "Accepted", data: `re ${data}` });
const replied = (data: string) => ({ ok: true, value: response(data) });

/** Has each side of a connection answer a DataTransfer when `answer` is called. */
function answering(connection: Connection) {
  const answers = new Map<string, Deferred>();
  for (const role of roles) {
    connection[role].handle("DataTransfer", ({ data }: { readonly data: string }) => {
      const answer = deferred();
      answers.set(data, answer);
      return answer.promise;
    });
  }
  return (data: string) => answers.get(data)!.resolve(response(data));
}

/** What forbids the second CALL. It holds for both sides. */
const synchronicity = {
  // "A Charge Point or Central System SHOULD NOT send a CALL message to the other
  // party unless all the CALL messages it sent before have been responded to or
  // have timed out."; per connection: its errata sheet, 3.5.
  "1.6": "J16 §4.1.1 SHOULD NOT",
  // "SHALL NOT […] unless the CALL message it sent before has been responded to or
  // has timed out […] this rule is per OCPP-J connection", in both.
  "2.0.1": "P4-201 §4.1.1 SHALL NOT",
  "2.1": "P4-21 §4.1.1 SHALL NOT",
} as const;

describe.each(editions.map((version) => [version, synchronicity[version]] as const))(
  "the texts of OCPP %s (%s send a second CALL)",
  (version) => {
    it.each(roles)("hold one unanswered CALL of a %s, until its reply", async (role) => {
      const { time, open } = endpoints(version);
      const connection = open();
      const answer = answering(connection);
      const side = connection[role];
      const operations = ["a", "b", "c"].map((data) => side.submit("DataTransfer", request(data)));
      for (const [index, data] of ["a", "b", "c"].entries()) {
        await time.advance(1_000);
        expect(side.called()).toHaveLength(index + 1);
        answer(data);
      }
      await time.advance(0);
      const outcomes = await Promise.all(operations.map(({ outcome }) => outcome));
      expect(outcomes).toEqual([replied("a"), replied("b"), replied("c")]);
      expect(side.texts().map(([, , , payload]) => payload)).toEqual(["a", "b", "c"].map(request));
      expect(time.pending).toBe(0);
    });

    it.each(roles)("let the next CALL of a %s go once one has timed out", async (role) => {
      const { time, open } = endpoints(version, { responseMs: 10, queueMs: null });
      const side = open(() => "drop")[role];
      const operations = ["a", "b"].map((data) => side.submit("DataTransfer", request(data)));
      await time.advance(9);
      expect(side.called()).toHaveLength(1);
      await time.advance(1);
      expect(side.called()).toHaveLength(2);
      expect(await operations[0]!.outcome).toEqual(unknown("response-deadline"));
      await time.advance(10);
      expect(time.pending).toBe(0);
    });

    it("let a CALL of each side cross, and replies leave meanwhile", async () => {
      const { time, open } = endpoints(version);
      const connection = open();
      const answer = answering(connection);
      const { station, csms } = connection;
      const operations = [
        station.submit("DataTransfer", request("s1")),
        station.submit("DataTransfer", request("s2")),
        csms.submit("DataTransfer", request("c1")),
        csms.submit("DataTransfer", request("c2")),
      ];
      const [s1, s2, c1, c2] = operations.map(({ messageId }) => messageId);
      await time.advance(0);
      const typesAndIds = () =>
        roles.map((role) => connection[role].texts().map(([type, id]) => [type, id]));
      expect(typesAndIds()).toEqual([[[2, s1]], [[2, c1]]]);
      // The station answers while its own CALL waits for a reply, and others wait
      // for that. So does the CSMS.
      answer("c1");
      await time.advance(0);
      const afterOne = [
        [2, s1],
        [3, c1],
      ];
      const oneMore = [
        [2, c1],
        [2, c2],
      ];
      expect(typesAndIds()).toEqual([afterOne, oneMore]);
      answer("s1");
      await time.advance(0);
      expect(typesAndIds()).toEqual([
        [...afterOne, [2, s2]],
        [...oneMore, [3, s1]],
      ]);
      answer("s2");
      answer("c2");
      await time.advance(0);
      const outcomes = await Promise.all(operations.map(({ outcome }) => outcome));
      expect(outcomes).toEqual(["s1", "s2", "c1", "c2"].map(replied));
      expect(time.pending).toBe(0);
    });

    it("of one connection hold back nothing of another", async () => {
      const { time, open } = endpoints(version);
      const [first, second] = [open(undefined, "one"), open(undefined, "two")];
      const answers = [answering(first), answering(second)];
      const unanswered = first.csms.submit("DataTransfer", request("a"));
      const behind = first.csms.submit("DataTransfer", request("b"));
      await time.advance(0);
      const other = second.csms.submit("DataTransfer", request("c"));
      await time.advance(0);
      answers[1]!("c");
      await time.advance(0);
      expect(await other.outcome).toEqual(replied("c"));
      expect([unanswered.state, behind.state]).toEqual(["awaiting-response", "queued"]);
      expect([first.csms.called().length, second.csms.called().length]).toEqual([1, 1]);
      answers[0]!("a");
      await time.advance(0);
      answers[0]!("b");
      await time.advance(0);
      expect(await behind.outcome).toEqual(replied("b"));
      expect(time.pending).toBe(0);
    });
  },
);

describe.each(editions.flatMap((version) => roles.map((role) => [version, role] as const)))(
  "the budgets of a CALL of OCPP %s (%s)",
  (version, role) => {
    const budgets = {
      queue: { queueMs: 10 },
      write: { writeMs: 10 },
      response: { responseMs: 10 },
      total: { totalMs: 10 },
    } as const;
    const none: Deadlines = { queueMs: null, writeMs: null, responseMs: null, totalMs: null };

    /** A session whose writes end when the test says so. */
    function open() {
      const time = createVirtualTime();
      const writes: { readonly frame: Frame; readonly end: () => void }[] = [];
      const write = (raw: string) =>
        new Promise<void>((end) => void writes.push({ frame: JSON.parse(raw) as Frame, end }));
      const { session, listener } = openPeer(version, role, write, {
        scheduler: time.scheduler,
        deadlines: none,
      });
      const events: ReturnType<typeof reported>[] = [];
      untyped(onEvent, session, "late-response", (event: SessionEvent) => {
        events.push(reported(event));
      });
      return {
        time,
        events,
        written: () => writes.map(({ frame: [, id] }) => id),
        handOver: async (index: number) => {
          writes[index]!.end();
          await time.advance(0);
        },
        submit: (data: string, deadlines: Deadlines = {}) =>
          untyped(submit, session, "DataTransfer", request(data), {
            deadlines,
          }) as Operation<unknown>,
        reply: async (messageId: string, data: string) => {
          listener.message(JSON.stringify([3, messageId, response(data)]));
          await time.advance(0);
        },
      };
    }

    it.each(["queue", "total"] as const)("elapse before the write: %s", async (budget) => {
      const x = open();
      const first = x.submit("first");
      const given = x.submit("a", budgets[budget]);
      const next = x.submit("next");
      await x.handOver(0);
      await x.time.advance(9);
      expect(given.state).toBe("queued");
      await x.time.advance(1);
      expect(await given.outcome).toEqual(failed({ kind: "deadline", deadline: budget }));
      await x.reply(first.messageId, "first");
      // Never sent: no reply can be that of it.
      await x.reply(given.messageId, "a");
      expect(x.events).toEqual([
        { type: "late-response", messageType: 3, messageId: given.messageId, reply: "unmatched" },
      ]);
      await x.handOver(1);
      await x.reply(next.messageId, "next");
      expect(await next.outcome).toEqual(replied("next"));
      expect(x.written()).toEqual([first.messageId, next.messageId]);
      expect(x.time.pending).toBe(0);
    });

    it.each([
      ["write", "writing"],
      ["total", "writing"],
      ["response", "awaiting-response"],
      ["total", "awaiting-response"],
    ] as const)("elapse after its write started: %s, %s", async (budget, state) => {
      const x = open();
      const given = x.submit("a", budgets[budget]);
      const next = x.submit("next");
      if (state === "awaiting-response") await x.handOver(0);
      await x.time.advance(9);
      expect(given.state).toBe(state);
      await x.time.advance(1);
      // Not a failure: the peer may have received it, and may have acted on it.
      const outcome = unknown(`${budget}-deadline`);
      expect(await given.outcome).toEqual(outcome);
      if (state === "writing") await x.handOver(0);
      await x.reply(given.messageId, "a");
      await x.reply(given.messageId, "a");
      const { messageId } = given;
      const late = { type: "late-response", messageType: 3, messageId, action: "DataTransfer" };
      expect(x.events).toEqual([
        { ...late, reply: "late" },
        { ...late, reply: "duplicate" },
      ]);
      expect([given.state, await given.outcome]).toEqual(["outcome-unknown", outcome]);
      await x.handOver(1);
      await x.reply(next.messageId, "next");
      expect(await next.outcome).toEqual(replied("next"));
      expect(x.written()).toEqual([messageId, next.messageId]);
      expect(x.time.pending).toBe(0);
    });
  },
);

interface Command {
  readonly from: Role;
  readonly action: string;
  readonly request: unknown;
  readonly response: unknown;
}

const accepted = { status: "Accepted" } as const;
const idToken = { idToken: "TAG", type: "ISO14443" } as const;
const started = {
  eventType: "Started",
  timestamp: at,
  triggerReason: "Authorized",
  seqNo: 0,
  transactionInfo: { transactionId: "t-1" },
} satisfies RequestOf<"2.0.1" | "2.1", "TransactionEvent">;
const variable = {
  attributeValue: "30",
  component: { name: "OCPPCommCtrlr" },
  variable: { name: "HeartbeatInterval" },
} as const;
const { attributeValue: _, ...variableOf } = variable;
const commands2: readonly Command[] = [
  { from: "csms", action: "Reset", request: { type: "Immediate" }, response: accepted },
  {
    from: "csms",
    action: "RequestStartTransaction",
    request: { remoteStartId: 1, idToken },
    response: accepted,
  },
  {
    from: "csms",
    action: "SetVariables",
    request: { setVariableData: [variable] },
    response: { setVariableResult: [{ attributeStatus: "Accepted", ...variableOf }] },
  },
  { from: "station", action: "TransactionEvent", request: started, response: {} },
];

/** Those that a peer may do twice when it is sent them twice. */
const commands: Readonly<Record<Edition, readonly Command[]>> = {
  "1.6": [
    { from: "csms", action: "Reset", request: { type: "Hard" }, response: accepted },
    {
      from: "csms",
      action: "RemoteStartTransaction",
      request: { idTag: "TAG", connectorId: 1 },
      response: accepted,
    },
    {
      from: "csms",
      action: "ChangeConfiguration",
      request: { key: "HeartbeatInterval", value: "30" },
      response: accepted,
    },
    {
      from: "station",
      action: "StartTransaction",
      request: { connectorId: 1, idTag: "TAG", meterStart: 0, timestamp: at },
      response: { idTagInfo: accepted, transactionId: 1 },
    },
  ],
  "2.0.1": commands2,
  "2.1": commands2,
};

describe.each(
  editions.flatMap((version) => commands[version].map((command) => ({ version, ...command }))),
)("$action of OCPP $version is sent once", ({ version, from, action, request, response }) => {
  const cause = new Error("cable cut");

  it.each([
    ["a response timeout", unknown("response-deadline")],
    ["a cancellation", unknown("canceled", { cause: "bored" })],
    ["a disconnection", unknown("closed", { cause })],
    ["a late reply", unknown("response-deadline")],
  ] as const)("whatever follows %s", async (why, expected) => {
    const { time, open } = endpoints(version);
    // The peer of the first connection acts on nothing, as far as `from` can tell.
    const first = open((role) => (role === from ? "drop" : "deliver"));
    const command = first[from].submit(action, request);
    await time.advance(0);
    expect(command.state).toBe("awaiting-response");
    const reply: Frame = [3, command.messageId, response];
    if (why === "a cancellation") command.cancel("bored");
    if (why === "a late reply") {
      await time.advance(30_000);
      await first[from].receive(reply);
    }
    // Time enough for the response deadline, and for what might follow it.
    if (why !== "a disconnection") await time.advance(3_600_000);
    first.link.disconnect(cause);
    await time.advance(0);
    expect([command.state, await command.outcome]).toEqual(["outcome-unknown", expected]);

    const second = open();
    await second[from].receive(reply);
    // A connection that works, and as much time.
    const probe = second[from].submit("DataTransfer", { vendorId: "Evidence" });
    await time.advance(3_600_000);
    expect(await probe.outcome).toMatchObject({ error: { kind: "remote" } });
    const called = [first, second].flatMap((connection) =>
      roles.flatMap((role) => connection[role].called()),
    );
    expect(called).toEqual([action, "DataTransfer"]);
    expect([command.state, await command.outcome]).toEqual(["outcome-unknown", expected]);
    const late = { type: "late-response", messageType: 3, messageId: command.messageId };
    // The second connection has no exchange of the first one.
    expect(first[from].lateReplies).toEqual(
      why === "a late reply" ? [{ ...late, action, reply: "late" }] : [],
    );
    expect(second[from].lateReplies).toEqual([{ ...late, reply: "unmatched" }]);
    expect(time.pending).toBe(0);
  });
});
