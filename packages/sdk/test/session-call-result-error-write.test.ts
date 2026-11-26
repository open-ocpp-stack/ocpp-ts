// The CALLRESULTERROR that the application gives a CALLRESULT it cannot process
// (P2-21 I08 Error Handling), on 2.1 only (P4-21 §4.2.3).
import { describe, expect, it } from "vite-plus/test";
import {
  callResultError,
  createCsms,
  createStation,
  onCall,
  onEvent,
  submit,
} from "../src/index.js";
import type { SessionEvent } from "../src/index.js";
import type { CallHistory } from "../src/rpc/engine.js";
import { createHistory } from "../src/rpc/history.js";
import { everywhere, exchanges, open, roles } from "./call-result-error-peer.js";
import { watchRejections } from "./rpc-integration-pair.js";
import { connectMemory } from "../src/transports/memory.js";
import { countingIds, offer21, reported, unwrap, untyped } from "./session-peer.js";
import { authorize } from "./samples/refuse-result.js";

watchRejections();

const answerError = (session: unknown, ...rest: readonly unknown[]) =>
  untyped(callResultError, session, ...rest) as Promise<unknown>;
const receipt = (messageId = "1", replaced = false) => ({
  ok: true,
  value: { messageId, written: true, replaced },
});
const notCorrelated = { ok: false, error: { kind: "not-correlated" } };

describe.each(roles)("on 2.1, a %s", (role) => {
  const { response } = exchanges[role]("2.1");

  /** A session whose CALL "1" got a valid CALLRESULT. */
  async function completed(options?: Parameters<typeof open>[2]) {
    const x = open("2.1", role, options);
    const outcome = x.call();
    await x.receive([3, "1", response]);
    await expect(outcome).resolves.toEqual({ ok: true, value: response });
    return x;
  }

  it("answers the CALLRESULT of its CALL with the code given", async () => {
    const x = await completed();
    await expect(answerError(x.session, "1", "FormatViolation")).resolves.toEqual(receipt());
    expect(x.written.slice(1)).toEqual([[5, "1", "FormatViolation", "", {}]]);
    expect(x.trace().slice(-1)).toEqual(["outgoing 5"]);
  });

  it("gives the description and details given", async () => {
    const x = await completed();
    const sent = answerError(x.session, "1", "InternalError", "Tariff not parsed", {
      at: "/tariff",
    });
    await expect(sent).resolves.toEqual(receipt());
    expect(x.written[1]).toEqual([5, "1", "InternalError", "Tariff not parsed", { at: "/tariff" }]);
  });

  it("answers once", async () => {
    const x = await completed();
    const both = [
      answerError(x.session, "1", "FormatViolation"),
      answerError(x.session, "1", "GenericError"),
    ];
    await expect(Promise.all(both)).resolves.toEqual([receipt(), notCorrelated]);
    await expect(answerError(x.session, "1", "GenericError")).resolves.toEqual(notCorrelated);
    expect(x.sent(5)).toEqual([[5, "1", "FormatViolation", "", {}]]);
  });

  it("keeps the 256 latest CALLs settled with a value, whichever were answered", async () => {
    const x = open("2.1", role);
    async function settle(id: number) {
      const outcome = x.call();
      await x.receive([3, String(id), response]);
      await expect(outcome).resolves.toEqual({ ok: true, value: response });
    }
    for (let id = 1; id <= 256; id += 1) await settle(id);
    await expect(answerError(x.session, "1", "FormatViolation")).resolves.toEqual(receipt("1"));
    // The CALL answered leaves room: none of the others is forgotten yet.
    await settle(257);
    await expect(answerError(x.session, "2", "FormatViolation")).resolves.toEqual(receipt("2"));
    await settle(258);
    await settle(259);
    await expect(answerError(x.session, "3", "FormatViolation")).resolves.toEqual(notCorrelated);
    await expect(answerError(x.session, "4", "FormatViolation")).resolves.toEqual(receipt("4"));
  });

  it("answers no id that it never sent", async () => {
    const x = await completed();
    await expect(answerError(x.session, "2", "FormatViolation")).resolves.toEqual(notCorrelated);
    await expect(answerError(x.session, 1, "FormatViolation")).resolves.toEqual(notCorrelated);
    expect(x.sent(5)).toEqual([]);
  });

  it("answers no CALL still awaiting its reply", async () => {
    const x = open("2.1", role);
    const operation = x.submit();
    await x.receive();
    await expect(answerError(x.session, "1", "FormatViolation")).resolves.toEqual(notCorrelated);
    expect(operation.state).toBe("awaiting-response");
    // Nor is the CALL counted as answered.
    await x.receive([3, "1", response]);
    await expect(operation.outcome).resolves.toEqual({ ok: true, value: response });
    await expect(answerError(x.session, "1", "FormatViolation")).resolves.toEqual(receipt());
  });

  it.each([
    ["a CALLERROR", [4, "1", "InternalError", "", {}]],
    ["an invalid CALLRESULT, answered already", [3, "1", {}]],
  ])("answers no CALL that got %s", async (_, frame) => {
    const x = open("2.1", role);
    const outcome = x.call();
    await x.receive(frame);
    await expect(outcome).resolves.toMatchObject({ ok: false });
    const before = x.sent(5).length;
    await expect(answerError(x.session, "1", "FormatViolation")).resolves.toEqual(notCorrelated);
    expect(x.sent(5)).toHaveLength(before);
  });

  it("answers no CALLRESULT that came after the end of its CALL", async () => {
    const x = open("2.1", role, { deadlines: { responseMs: 1000 } });
    const late = x.submit();
    await x.receive();
    await x.time.advance(1000);
    await x.receive([3, "1", response]);
    expect(late.state).toBe("outcome-unknown");
    await expect(answerError(x.session, "1", "FormatViolation")).resolves.toEqual(notCorrelated);
    expect(x.sent(5)).toEqual([]);
  });

  it("answers no CALL of another connection", async () => {
    // One identity: both connections share the history of its calls.
    const history: CallHistory = createHistory();
    const x = await completed({ history });
    const other = open("2.1", role, { history });
    await expect(answerError(other.session, "1", "FormatViolation")).resolves.toEqual(
      notCorrelated,
    );
    expect(other.written).toEqual([]);
    await expect(answerError(x.session, "1", "FormatViolation")).resolves.toEqual(receipt());
    expect(x.sent(5)).toEqual([[5, "1", "FormatViolation", "", {}]]);
  });

  it("writes nothing once the connection has ended", async () => {
    const x = await completed();
    x.listener.closed(new Error("gone"));
    await expect(answerError(x.session, "1", "FormatViolation")).resolves.toEqual({
      ok: false,
      error: { kind: "closed", cause: expect.any(Error) },
    });
    expect(x.sent(5)).toEqual([]);
  });

  it.each([
    ["a description too long", ["FormatViolation", "x".repeat(256), {}]],
    ["details that are not an object", ["FormatViolation", "", []]],
    ["a code of no table", ["Unparsable", "", {}]],
    ["a code of 1.6", ["OccurenceConstraintViolation", "", {}]],
  ])("answers InternalError for %s, as a handler", async (_, given) => {
    const x = await completed();
    await expect(answerError(x.session, "1", ...given)).resolves.toEqual(receipt("1", true));
    expect(x.sent(5)).toEqual([[5, "1", "InternalError", "", {}]]);
  });

  it("answers InternalError for an error larger than its queue takes", async () => {
    const x = await completed({ limits: { maxBytes: 64 } });
    await expect(answerError(x.session, "1", "FormatViolation", "x".repeat(64))).resolves.toEqual(
      receipt("1", true),
    );
    expect(x.sent(5)).toEqual([[5, "1", "InternalError", "", {}]]);
  });

  it("allows 255 characters of description", async () => {
    const x = await completed();
    await expect(answerError(x.session, "1", "FormatViolation", "x".repeat(255))).resolves.toEqual(
      receipt(),
    );
    expect(x.sent(5)).toEqual([[5, "1", "FormatViolation", "x".repeat(255), {}]]);
  });

  it("waits for the writes before it, in their order", async () => {
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    const x = await completed({ write: ([type]) => (type === 3 ? held : Promise.resolve()) });
    x.handle(() => exchanges[role === "csms" ? "station" : "csms"]("2.1").response);
    const peer = exchanges[role === "csms" ? "station" : "csms"]("2.1");
    await x.receive([2, "p", peer.action, peer.request]);
    expect(x.written.at(-1)?.[0]).toBe(3);
    let settled = false;
    const sent = answerError(x.session, "1", "FormatViolation").then((result) => {
      settled = true;
      return result;
    });
    await x.receive();
    expect([settled, x.sent(5)]).toEqual([false, []]);
    release();
    await expect(sent).resolves.toEqual(receipt());
    expect(x.written.map(([type, id]) => `${type} ${id}`)).toEqual(["2 1", "3 p", "5 1"]);
  });

  it("ends a write that never ends at its deadline", async () => {
    const x = await completed({
      write: ([type]) => (type === 5 ? new Promise(() => {}) : Promise.resolve()),
      deadlines: { writeMs: 500 },
    });
    const events: SessionEvent[] = [];
    onEvent(x.session, "write-failure", (event) => void events.push(event));
    const sent = answerError(x.session, "1", "FormatViolation");
    await x.receive();
    await x.time.advance(500);
    await expect(sent).resolves.toEqual({
      ok: false,
      error: { kind: "outcome-unknown", reason: "write-deadline" },
    });
    // Its caller is told: no event is.
    expect(events.map(reported)).toEqual([]);
  });

  it("rejects a session that no negotiation gave", async () => {
    await expect(
      answerError({ version: "2.1", binding: "json", role }, "1", "Nope"),
    ).rejects.toThrow(TypeError);
  });
});

describe.each(everywhere.filter(({ answers }) => !answers))(
  "on $version, a $role",
  ({ version, role }) => {
    it("answers no CALLRESULT, which its edition has no frame for", async () => {
      const x = open(version, role);
      const outcome = x.call();
      await x.receive([3, "1", exchanges[role](version).response]);
      await expect(outcome).resolves.toMatchObject({ ok: true });
      await expect(answerError(x.session, "1", "FormatViolation")).resolves.toEqual({
        ok: false,
        error: { kind: "unsupported-version" },
      });
      expect(x.written).toHaveLength(1);
    });
  },
);

describe("the sample of docs/rpc.md", () => {
  const tariff = { tariffId: "t1", currency: "EUR" };
  const response = { idTokenInfo: { status: "Accepted" }, tariff };

  it.each([
    [true, true, []],
    [false, false, [[5, "1", "FormatViolation", "Tariff not supported", {}]]],
  ])("with a tariff it can apply (%s), allows charging: %s", async (applies, allowed, refused) => {
    const x = open("2.1", "station");
    const authorized = authorize(x.session as never, "04A2", () => applies);
    await x.receive([3, "1", response]);
    await expect(authorized).resolves.toBe(allowed);
    expect(x.sent(2)).toEqual([
      [2, "1", "Authorize", { idToken: { idToken: "04A2", type: "ISO14443" } }],
    ]);
    expect(x.sent(5)).toEqual(refused);
  });

  it("allows no charging without a response", async () => {
    const x = open("2.1", "station");
    const authorized = authorize(x.session as never, "04A2", () => true);
    await x.receive([4, "1", "InternalError", "", {}]);
    await expect(authorized).resolves.toBe(false);
  });
});

describe("the receipt of callResultError, in memory", () => {
  /** A 2.1 station whose Heartbeat got its CALLRESULT. */
  async function answered() {
    const limits = { maxBytes: 80 };
    const station = createStation({ offers: [offer21], ids: countingIds(), limits });
    const csms = createCsms({ offers: [offer21] });
    const sessions = unwrap(connectMemory(station, csms));
    const currentTime = "2026-01-01T00:00:00.000Z";
    onCall(sessions.csms, "Heartbeat", () => ({ currentTime }));
    const operation = submit(sessions.station, "Heartbeat", {});
    await expect(operation.outcome).resolves.toEqual({ ok: true, value: { currentTime } });
    return { session: sessions.station, messageId: operation.messageId };
  }

  it.each([
    ["an error that is written as given", "FormatViolation", "", false],
    ["a description beyond 255 characters", "FormatViolation", "x".repeat(256), true],
    ["an error larger than the queue takes", "FormatViolation", "x".repeat(100), true],
  ] as const)("tells whether %s was replaced", async (_, code, description, replaced) => {
    const { session, messageId } = await answered();
    await expect(callResultError(session, messageId, code, description)).resolves.toEqual({
      ok: true,
      value: { messageId, written: true, replaced },
    });
  });
});
