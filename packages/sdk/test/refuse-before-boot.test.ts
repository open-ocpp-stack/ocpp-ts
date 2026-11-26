// A CSMS that refuses a station before boot acceptance, with public API only.
//
// What the editions say of a CSMS (station to CSMS):
// - 1.6: it "is RECOMMENDED to respond" SecurityError to the CALLs "other then
//   BootNotification" received before the Charge Point is accepted (OCPP-J 1.6
//   errata §3.10, new §5.6). No message is exempted, yet a Pending Charge
//   Point "SHALL NOT send request messages" unless a TriggerMessage.req
//   instructed it to (Core 1.6 §4.2), so the example takes those too.
// - 2.0.1 and 2.1 Part 2, once it rejected the BootNotificationRequest: it SHALL,
//   to any message that is not one (FR.04, B03.FR.07). Nothing is exempted.
// - 2.0.1 and 2.1 Part 2, while Pending: it SHALL (B01.FR.10, B02.FR.09), except
//   to a message triggered by TriggerMessageRequest, GetBaseReportRequest or
//   GetReportRequest.
// Policy of this example, which no clause settles: on 2.x the same before any
// BootNotification and after one whose handler failed, on every edition an
// acceptance that outlives its connection or a later BootNotification that is
// aborted, and the SENDs of 2.1 that are dropped.
import { describe, expect, it } from "vite-plus/test";
import {
  call,
  connectMemory,
  createCsms,
  createStation,
  onCalls,
  onSend,
  send,
} from "../src/index.js";
import type { HandlerContext, Result } from "../src/index.js";
import { createVirtualTime } from "../src/testing/index.js";
import { createMemoryLink } from "../src/transports/memory.js";
import { at, editions, stream, streamed } from "./handler-peer.js";
import type { Edition } from "./handler-peer.js";
import { deferred, watchRejections } from "./rpc-integration-pair.js";
import type { Deferred } from "./rpc-integration-pair.js";
import { refuseBeforeBoot } from "./samples/refuse-before-boot.js";
import { offer16, offer201, offer21, untyped, unwrap } from "./session-peer.js";

watchRejections();

const offers = { "1.6": offer16, "2.0.1": offer201, "2.1": offer21 };
const security = { code: "SecurityError", description: "", details: {} };
type Status = "Accepted" | "Pending" | "Rejected" | "fails" | Deferred;

/** A CSMS whose stations connect by their identity. */
function open(version: Edition, triggered?: (context: HandlerContext) => boolean) {
  const boot =
    version === "1.6"
      ? { chargePointVendor: "Example", chargePointModel: "M" }
      : { reason: "PowerUp", chargingStation: { vendorName: "Example", model: "M" } };
  const handled: string[] = [];
  let status: Status = "Accepted";
  const offer = offers[version];
  const time = createVirtualTime({ start: new Date(at) });
  const { clock, scheduler } = time;
  const middleware = [refuseBeforeBoot(triggered)];
  const csms = createCsms({ offers: [offer], middleware, clock, scheduler });
  const station = createStation({ offers: [offer] });

  function connect(identity = "CP-1") {
    /** What the CSMS wrote. */
    const answers: unknown[] = [];
    const link = createMemoryLink({
      intercept: ({ from, raw }) => {
        if (from === "csms") answers.push(JSON.parse(raw));
        return { kind: "deliver" };
      },
    });
    const sessions = unwrap(connectMemory(station, csms, { identity, link }));
    untyped(onCalls, sessions.csms, {
      BootNotification: () => {
        if (status === "fails") throw new Error("The database is down");
        if (typeof status === "object") return status.promise;
        return { status, currentTime: at, interval: 10 };
      },
      Heartbeat: () => {
        handled.push(identity);
        return { currentTime: at };
      },
    });
    /** `ok`, or why not. */
    const ask = async (action: string, request: object = {}) => {
      const result = (await untyped(call, sessions.station, action, request)) as Result<
        unknown,
        unknown
      >;
      return result.ok ? "ok" : result.error;
    };
    return {
      link,
      sessions,
      answers,
      ask,
      heartbeat: () => ask("Heartbeat"),
      boot: (answer: Status) => {
        status = answer;
        return ask("BootNotification", boot);
      },
    };
  }
  return { connect, handled, time };
}

const refused = expect.objectContaining(security) as unknown;

describe.each(editions)("a CSMS that refuses a station before boot, on %s", (version) => {
  it("answers SecurityError before any BootNotification, and runs no handler", async () => {
    const { connect, handled } = open(version);
    const { heartbeat } = connect();
    expect(await heartbeat()).toEqual({ kind: "remote", ...security });
    expect(handled).toEqual([]);
  });

  it("answers SecurityError, and not NotSupported, to an action without handler", async () => {
    const { ask, boot } = open(version).connect();
    const vendor = () => ask("DataTransfer", { vendorId: "Example" });
    expect(await vendor()).toEqual(refused);
    await boot("Accepted");
    expect(await vendor()).toMatchObject({ kind: "remote", code: "NotSupported" });
  });

  it.each<[string, readonly Status[], boolean]>([
    ["Accepted", ["Accepted"], true],
    ["Pending", ["Pending"], false],
    ["Rejected", ["Rejected"], false],
    ["Pending then Accepted", ["Pending", "Accepted"], true],
    ["Accepted then Pending", ["Accepted", "Pending"], false],
    ["Accepted then Rejected", ["Accepted", "Rejected"], false],
    ["nothing, for its handler failed", ["fails"], false],
    ["Accepted, then nothing", ["Accepted", "fails"], false],
  ])("that it answered %s", async (_, answers, accepted) => {
    const { boot, heartbeat } = open(version).connect();
    for (const answer of answers) {
      expect(await boot(answer)).toEqual(
        answer === "fails" ? expect.objectContaining({ code: "InternalError" }) : "ok",
      );
    }
    expect(await heartbeat()).toEqual(accepted ? "ok" : refused);
  });

  it("takes what it asked for while Pending, and nothing else", async () => {
    const asked: string[] = [];
    const { connect } = open(version, ({ action, connection }) => {
      asked.push(`${connection.identity} ${action}`);
      return action === "Heartbeat";
    });
    const { ask, boot, heartbeat } = connect();
    expect(await heartbeat()).toEqual(refused);
    await boot("Rejected");
    expect(await heartbeat()).toEqual(refused);
    expect(asked).toEqual([]);
    await boot("Pending");
    expect(await heartbeat()).toBe("ok");
    expect(await ask("DataTransfer", { vendorId: "Example" })).toEqual(refused);
    expect(asked).toEqual(["CP-1 Heartbeat", "CP-1 DataTransfer"]);
  });

  it("keeps the code of an invalid payload, for validation comes first", async () => {
    const { link, answers } = open(version).connect();
    for (const frame of ['"Heartbeat",{"wrong":1}', '"Heartbeat",[]', '"Nothing",{}']) {
      await link.station.write(`[2,"a-1",${frame}]`);
    }
    await new Promise<void>((resolve) => setImmediate(resolve));
    const payloadCode = version === "1.6" ? "FormationViolation" : "ProtocolError";
    expect(answers).toEqual(
      [payloadCode, payloadCode, "NotImplemented"].map((code) => [4, "a-1", code, "", {}]),
    );
  });

  it("keeps the stations apart, and an acceptance over a reconnection", async () => {
    const { connect, handled } = open(version);
    const [first, second] = [connect("CP-1"), connect("CP-2")];
    await first.boot("Accepted");
    expect(await first.heartbeat()).toBe("ok");
    expect(await second.heartbeat()).toEqual(refused);
    first.link.disconnect();
    expect(await connect("CP-1").heartbeat()).toBe("ok");
    await second.boot("Rejected");
    expect(await second.heartbeat()).toEqual(refused);
    expect(handled).toEqual(["CP-1", "CP-1"]);
  });
});

describe.each(editions)(
  "a CSMS whose BootNotification ends after its message, on %s",
  (version) => {
    const response = (status: string) => ({ status, currentTime: at, interval: 10 });

    it.each<[string, (held: Deferred) => void]>([
      ["is answered Rejected", ({ resolve }) => resolve(response("Rejected"))],
      ["is answered Pending", ({ resolve }) => resolve(response("Pending"))],
      ["throws", ({ reject }) => reject(new Error("late"))],
    ])("keeps the acceptance of a new connection when the old one %s", async (_, end) => {
      const { connect, time } = open(version);
      const [first, held] = [connect(), deferred()];
      const cut = first.boot(held);
      await time.advance(0);
      first.link.disconnect();
      expect(await cut).toMatchObject({ kind: "outcome-unknown" });
      const next = connect();
      expect(await next.boot("Accepted")).toBe("ok");
      expect(await next.heartbeat()).toBe("ok");
      end(held);
      await time.advance(0);
      expect(await next.heartbeat()).toBe("ok");
    });

    it("does not accept a station on a connection that ended", async () => {
      const { connect, time } = open(version);
      const [first, held] = [connect(), deferred()];
      const cut = first.boot(held);
      await time.advance(0);
      first.link.disconnect();
      await cut;
      held.resolve(response("Accepted"));
      await time.advance(0);
      expect(await connect().heartbeat()).toEqual(refused);
    });

    it.each<[string, readonly Status[], boolean]>([
      ["an acceptance", ["Accepted"], true],
      ["a refusal", ["Accepted", "Rejected"], false],
      ["nothing", [], false],
    ])("keeps %s when its deadline elapses", async (_, before, accepted) => {
      const { connect, time } = open(version);
      const { boot, heartbeat } = connect();
      for (const status of before) await boot(status);
      const held = deferred();
      const late = boot(held);
      await time.advance(30_000);
      expect(await late).toMatchObject({ code: "InternalError" });
      expect(await heartbeat()).toEqual(accepted ? "ok" : refused);
      held.resolve(response(accepted ? "Rejected" : "Accepted"));
      await time.advance(0);
      expect(await heartbeat()).toEqual(accepted ? "ok" : refused);
    });
  },
);

it("a 2.1 CSMS drops a SEND before boot acceptance, without any answer", async () => {
  const { boot, sessions, answers } = open("2.1").connect();
  const got: unknown[] = [];
  untyped(onSend, sessions.csms, stream, (payload: unknown) => void got.push(payload));
  const sendOnce = () => untyped(send, sessions.station, stream, streamed);
  for (const status of ["Pending", "Accepted"] as const) {
    expect(await sendOnce()).toMatchObject({ ok: true });
    expect(await boot(status)).toBe("ok");
    expect(got).toEqual([]);
  }
  expect(await sendOnce()).toMatchObject({ ok: true });
  // After the SEND, for the link keeps the order.
  expect(await boot("Accepted")).toBe("ok");
  expect(got).toEqual([streamed]);
  // The BootNotifications were answered, and nothing else.
  expect(answers).toMatchObject([1, 2, 3].map(() => [3, expect.any(String), {}]));
});
