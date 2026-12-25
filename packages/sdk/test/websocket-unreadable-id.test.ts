// A CALLRESULT whose message id cannot be read, or is too long, replayed over real WebSocket
// sockets on the loopback (#112): 1.6 and 2.0.1 drop it (P4-201 §4.2.3, "is
// allowed to drop"), 2.1 answers each with a CALLRESULTERROR (P2-21 FR.06), "-1", or
// the id itself when it is only too long (#430).
// Such a reply settles no CALL, and an error frame is never answered.
import { afterEach, describe, expect, it } from "vite-plus/test";

import { submit } from "../src/index.js";
import type { Operation } from "../src/index.js";
import { closeAll, until } from "./websocket-loopback.js";
import { callError, replay, sides, versions } from "./websocket-raw-peer.js";
import type { Peer, Version } from "./websocket-raw-peer.js";
import { untyped } from "./session-peer.js";

afterEach(closeAll);

const longId = "r".repeat(37);

/** The CALLRESULTs whose id is missing, empty, not a string, or over 36 characters. */
const unreadableIds = [
  ["missing", "[3]"],
  ["empty", '[3,"",{}]'],
  ["a number", "[3,7,{}]"],
  ["null", "[3,null,{}]"],
  ["an object", "[3,{},{}]"],
  ["37 characters long", `[3,"${longId}",{}]`],
] as const;

/** What `version` owes for such CALLRESULTs: a CALLRESULTERROR each on 2.1. */
const owed = (version: Version, frames: readonly string[]): string[] =>
  version === "2.1"
    ? frames.map((frame) =>
        JSON.stringify([5, frame.includes(longId) ? longId : "-1", "RpcFrameworkError", "", {}]),
      )
    : [];

/** The code of a CALL whose envelope is wrong (rows 6 and 7 of the decoder table). */
const wrapperCode = (version: Version): string =>
  version === "1.6" ? "FormationViolation" : "RpcFrameworkError";

/** The CALL the endpoint wrote, once it is written, and its id. */
async function sentCall(peer: Peer): Promise<string> {
  await until(() => peer.written.some((frame) => frame.startsWith("[2,")));
  const frame = peer.written.find((text) => text.startsWith("[2,")) ?? "";
  peer.written.splice(0);
  return (JSON.parse(frame) as [number, string])[1];
}

describe.each(sides)("an SDK %s", (_name, open) => {
  describe.each(versions)("on %s", (version) => {
    it.each(unreadableIds)(
      "answers a CALLRESULT whose id is %s as its edition owes",
      async (_, frame) => {
        const peer = await open(version);
        expect(await replay(peer, [frame])).toStrictEqual(owed(version, [frame]));
      },
    );

    it("answers each of 20 such CALLRESULTs once on 2.1, and none elsewhere", async () => {
      const peer = await open(version);
      const frames = Array.from({ length: 20 }, (_, index) => unreadableIds[index % 6]![1]);
      expect(await replay(peer, frames)).toStrictEqual(owed(version, frames));
    });

    it("never answers the error frames its peer echoes, so two peers cannot loop", async () => {
      const peer = await open(version);
      // Each error frame the endpoint writes comes back as a CALLERROR with its
      // id, and on 2.1 as a CALLRESULTERROR too.
      peer.echoErrors((text) => {
        const [, id, ...rest] = JSON.parse(text) as unknown[];
        const echoes = [JSON.stringify([4, id, ...rest])];
        if (version === "2.1") echoes.push(JSON.stringify([5, id, ...rest]));
        return echoes;
      });
      // A CALL with a wrong action owes a CALLERROR on every edition.
      const frames = ["[3,7,{}]", '[2,"l1","",{}]', '[3,"",{}]', `[2,"${longId}","Reset",{}]`];
      const answers = [
        owed(version, [frames[0]!]),
        callError("l1", wrapperCode(version)),
        owed(version, [frames[2]!]),
        callError(longId, wrapperCode(version)),
      ];
      expect(await replay(peer, frames)).toStrictEqual(answers.flat());
      // Each round bounds the echoes of the one before with its sentinel.
      for (let round = 1; round <= 5; round += 1) {
        peer.written.splice(0);
        expect(await replay(peer, [])).toStrictEqual([]);
      }
      expect(peer.echoed()).toBe(answers.flat().length);
    });

    it("leaves its pending CALL to the CALLRESULT that carries its id", async () => {
      const peer = await open(version);
      // The middleware of a CSMS takes its session on the first CALL it reads.
      await replay(peer, []);
      peer.written.splice(0);
      const { action, response } = peer.exchange;
      const operation = untyped(submit, peer.session, action, {}) as Operation<unknown>;
      const id = await sentCall(peer);
      const frames = unreadableIds.map(([, frame]) => frame);
      expect(await replay(peer, frames)).toStrictEqual(owed(version, frames));
      expect(operation.state).toBe("awaiting-response");
      peer.send(JSON.stringify([3, id, response]));
      await expect(operation.outcome).resolves.toEqual({ ok: true, value: response });
    });
  });
});
