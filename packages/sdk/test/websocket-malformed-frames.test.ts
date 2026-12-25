// Malformed frames replayed over real WebSocket sockets on the loopback (#112,
// acceptance criteria 2 and 3): what an SDK endpoint writes back to a raw `ws`
// peer, per version. The expected frames follow the decoder table of
// docs/ocpp-j-codec.md ("Decoder decisions") and the session's due responses;
// they pin today's behaviour. Silence is bounded by a sentinel: after the
// refused frames the peer sends a valid CALL, and the frames are read once its
// answer arrives, so a refusal written in between would be seen first.
import { afterEach, describe, expect, it } from "vite-plus/test";

import { closeAll } from "./websocket-loopback.js";
import { callError, replay, sides, versions } from "./websocket-raw-peer.js";
import type { Version } from "./websocket-raw-peer.js";

afterEach(closeAll);

const stream = { id: 0, pending: 0, basetime: "2026-01-01T00:00:00Z", data: [{ t: 0, v: "10" }] };

/** The CALLERROR with id "-1" that 2.x owes for a frame it cannot read (P4 §4.2.3); none on 1.6. */
const unreadable = (version: Version, count: number): string[] =>
  version === "1.6"
    ? []
    : Array.from({ length: count }, () => callError("-1", "RpcFrameworkError"));

/**
 * The CALLRESULTERROR with id "-1" that 2.1 owes for a CALLRESULT it cannot read
 * (P2-21 FR.06); dropped on 1.6 and 2.0.1 (P4-201 §4.2.3, "allowed to drop").
 */
const unreadableResult = (version: Version, count: number): string[] =>
  version === "2.1"
    ? Array.from({ length: count }, () => JSON.stringify([5, "-1", "RpcFrameworkError", "", {}]))
    : [];

/** The code of a CALL whose envelope is wrong: rows 6 and 7 of the decoder table. */
const wrapperCode = (version: Version): string =>
  version === "1.6" ? "FormationViolation" : "RpcFrameworkError";

describe.each(sides)("an SDK %s", (_name, open) => {
  it.each(versions)(
    'answers a text that is not JSON, or not an array, with "-1" on 2.x and ignores it on 1.6 (%s)',
    async (version) => {
      const peer = await open(version);
      const frames = ['[2,"m1","Heartbeat",{}', "not json", "{}", '"text"', "42", "null"];
      expect(await replay(peer, frames)).toStrictEqual(unreadable(version, frames.length));
    },
  );

  it.each(versions)(
    'answers a CALL whose id cannot be read with "-1" on 2.x and ignores it on 1.6 (%s)',
    async (version) => {
      const peer = await open(version);
      const frames = ['[2,7,"Heartbeat",{}]', '[2,"","Heartbeat",{}]', '[2,null,"Heartbeat",{}]'];
      expect(await replay(peer, frames)).toStrictEqual(unreadable(version, frames.length));
    },
  );

  it.each(versions)(
    "answers a CALL with an invalid action or arity with the code of its version (%s)",
    async (version) => {
      const peer = await open(version);
      const frames = [
        '[2,"a1","",{}]',
        '[2,"a2",7,{}]',
        '[2,"a3","Heartbeat"]',
        '[2,"a4"]',
        '[2,"a5","Heartbeat",{},{},{}]',
      ];
      const code = wrapperCode(version);
      expect(await replay(peer, frames)).toStrictEqual(
        ["a1", "a2", "a3", "a4", "a5"].map((id) => callError(id, code)),
      );
    },
  );

  it.each(versions)(
    "answers a five-element CALL with the code of its version, but ignores a signed CALL on 2.x (%s)",
    async (version) => {
      const peer = await open(version);
      // [2, id, extension, signedAction, signedPayload] on 2.x (P4 §7.1).
      const frames = [
        '[2,"g1","Heartbeat",{},{}]',
        '[2,"g2",{},"Heartbeat-Signed",{}]',
        '[2,"g3",{},"Heartbeat-Signed",[]]',
      ];
      const code = wrapperCode(version);
      // Signed CALLs, valid or with a malformed extension or payload, are dropped (#54).
      const answered = version === "1.6" ? ["g1", "g2", "g3"] : ["g1"];
      expect(await replay(peer, frames)).toStrictEqual(answered.map((id) => callError(id, code)));
    },
  );

  it.each(versions)("ignores an unknown numeric message type (%s)", async (version) => {
    const peer = await open(version);
    const frames = ['[0,"u1","Heartbeat",{}]', '[1,"u2",{}]', '[7,"u3",{}]', '[2.5,"u4",{}]'];
    expect(await replay(peer, frames)).toStrictEqual([]);
  });

  it.each(["1.6", "2.0.1"] as const)(
    "ignores a SEND or a CALLRESULTERROR on a version that does not define it (%s)",
    async (version) => {
      const peer = await open(version);
      const frames = [
        `[6,"n1","NotifyPeriodicEventStream",${JSON.stringify(stream)}]`,
        '[5,"n2","GenericError","",{}]',
      ];
      expect(await replay(peer, frames)).toStrictEqual([]);
    },
  );

  it.each(versions)(
    "ignores a message type that is missing or not a number (%s)",
    async (version) => {
      const peer = await open(version);
      const frames = ["[]", '["2","t1","Heartbeat",{}]', '[null,"t2","Heartbeat",{}]', "[[2]]"];
      expect(await replay(peer, frames)).toStrictEqual([]);
    },
  );

  it.each(versions)(
    "never answers a CALLERROR, even malformed, so two peers cannot loop (%s)",
    async (version) => {
      const peer = await open(version);
      // The peer echoes every error frame it reads, as a peer that answers errors would.
      peer.echoErrors();
      const malformed = [
        '[4,"l1","GenericError","",{}]',
        '[4,"unknown","GenericError","",{}]',
        '[4,"l1",7,"",{}]',
        '[4,"l1","GenericError",7,{}]',
        '[4,"l1","GenericError","",[]]',
        '[4,"l1","GenericError"]',
        '[4,7,"GenericError","",{}]',
        `[4,"l1","GenericError","${"x".repeat(300)}",{}]`,
      ];
      // A refused CALL starts the exchange: the endpoint owes it one CALLERROR,
      // which the peer echoes before the next round.
      expect(await replay(peer, ['[2,"l1","",{}]', ...malformed])).toStrictEqual([
        callError("l1", wrapperCode(version)),
      ]);
      // Each round bounds the echoes of the one before with its sentinel.
      for (let round = 1; round <= 3; round += 1) {
        peer.written.splice(0);
        expect(await replay(peer, malformed)).toStrictEqual([]);
      }
      expect(peer.echoed()).toBe(1);
    },
  );

  it.each(["2.1"] as const)(
    "never answers a SEND or a CALLRESULTERROR on %s, valid or malformed",
    async (version) => {
      const peer = await open(version);
      const frames = [
        `[6,"s1","NotifyPeriodicEventStream",${JSON.stringify(stream)}]`,
        '[6,"s2","",{}]',
        '[6,"s3","NotifyPeriodicEventStream"]',
        '[6,"s4","NotifyPeriodicEventStream",[]]',
        '[6,7,"NotifyPeriodicEventStream",{}]',
        '[5,"r1","GenericError","",{}]',
        '[5,"r2","GenericError"]',
        '[5,"r3",7,"",{}]',
        '[5,7,"GenericError","",{}]',
      ];
      expect(await replay(peer, frames)).toStrictEqual([]);
    },
  );

  it.each(versions)(
    'answers a CALLRESULT whose id cannot be read with "-1" on 2.1 and ignores it on 1.6 and 2.0.1 (%s)',
    async (version) => {
      const peer = await open(version);
      const frames = ["[3,7,{}]", '[3,"",{}]'];
      expect(await replay(peer, frames)).toStrictEqual(unreadableResult(version, frames.length));
    },
  );

  it.each(versions)(
    "answers a CALL whose id is over 36 characters with that id (%s)",
    async (version) => {
      const peer = await open(version);
      const longest = "i".repeat(36);
      const tooLong = "i".repeat(37);
      const frames = [`[2,"${tooLong}","Heartbeat",{}]`, `[2,"${longest}","",{}]`];
      expect(await replay(peer, frames)).toStrictEqual([
        callError(tooLong, wrapperCode(version)),
        callError(longest, wrapperCode(version)),
      ]);
    },
  );

  it.each(versions)(
    "keeps the session open after each refusal: a valid CALL is still answered (%s)",
    async (version) => {
      const peer = await open(version);
      const frames = [
        "not json",
        '[2,7,"Heartbeat",{}]',
        '[2,"k1","",{}]',
        '[7,"k2",{}]',
        '["2","k3","Heartbeat",{}]',
        '[4,"k4","GenericError"]',
        '[3,"k5",{}]',
        "[3,7,{}]",
      ];
      for (const frame of frames) {
        await replay(peer, [frame]);
        peer.written.splice(0);
      }
      expect(peer.closed()).toBe(false);
    },
  );
});
