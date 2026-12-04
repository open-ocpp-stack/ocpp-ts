// The key of a station identity over a memory link: the CSMS keys its
// message-id history and its orphaned handlers as `listenWebSocket` does
// (`websocket-listen.test.ts`), the station by the identity as given, as
// `connectWebSocket` does (`websocket-connect.test.ts`).
import { describe, expect, it } from "vite-plus/test";

import { call, createCsms, createStation, onCall, onEvent } from "../src/index.js";
import type { IdGenerator, Role } from "../src/index.js";
import { createSeededIds, createVirtualTime } from "../src/testing/index.js";
import { connectMemory, createMemoryLink } from "../src/transports/memory.js";
import { offer16, offer201, offer21, untyped, unwrap } from "./session-peer.js";

const offers = { "1.6": offer16, "2.0.1": offer201, "2.1": offer21 };
type Offer = keyof typeof offers;
type IdentityCase = "insensitive" | "sensitive";

const caseOf = (identityCase: IdentityCase | undefined) =>
  identityCase === undefined ? {} : { identityCase };

/** Gives these ids in turn, then `spare`. */
const queued = (...given: string[]): IdGenerator => ({ next: () => given.shift() ?? "spare" });

/**
 * Endpoints whose `role` has the ids `c1`, `m1`, `c2`, `m1`, `m2`: connects `CP1`
 * then `second`, has `role` send a DataTransfer on each connection, and gives
 * the ids of its CALLs. `m1` twice: the history of `CP1` is not that of `second`.
 */
async function callIds(
  offer: Offer,
  role: Role,
  second: string,
  identityCase?: IdentityCase,
): Promise<string[]> {
  const time = createVirtualTime();
  const ports = { clock: time.clock, scheduler: time.scheduler };
  const idsOf = (side: Role) =>
    side === role ? queued("c1", "m1", "c2", "m1", "m2") : createSeededIds(side === "csms" ? 2 : 3);
  const station = createStation({ offers: [offers[offer]], ...ports, ids: idsOf("station") });
  const csms = createCsms({ offers: [offers[offer]], ...ports, ids: idsOf("csms") });
  const sent: string[] = [];
  for (const identity of ["CP1", second]) {
    const link = createMemoryLink({
      scheduler: time.scheduler,
      intercept({ from, raw }) {
        if (from === role) sent.push(JSON.parse(raw)[1]);
        return { kind: "drop" };
      },
    });
    const sessions = unwrap(
      connectMemory(station, csms, { link, identity, ...caseOf(identityCase) }),
    );
    void untyped(call, sessions[role], "DataTransfer", { vendorId: "v" });
    await time.advance(0);
    link.disconnect();
    await time.advance(0);
  }
  return sent;
}

/**
 * Endpoints whose DataTransfer handlers on `role` never end, with one orphan per
 * identity: `visit` connects `identity`, has the other side call `role`, and
 * disconnects. `handled` lists the identities whose handler ran; `opened`, the
 * identities of the sessions that `role` opened.
 */
function orphaning(offer: Offer, role: Role, identityCase?: IdentityCase) {
  const time = createVirtualTime();
  const options = (side: Role) => ({
    offers: [offers[offer]] as const,
    clock: time.clock,
    scheduler: time.scheduler,
    ids: createSeededIds(side === "csms" ? 2 : 3),
    handlers: { maxOrphanedPerIdentity: 1, deadlineMs: null },
  });
  const station = createStation(options("station"));
  const csms = createCsms(options("csms"));
  const endpoint = role === "csms" ? csms : station;
  const handled: string[] = [];
  const opened: string[] = [];
  onEvent(endpoint, "session-opened", ({ identity }) => void opened.push(identity));
  const caller: Role = role === "csms" ? "station" : "csms";
  async function visit(identity: string) {
    const link = createMemoryLink({ scheduler: time.scheduler });
    const sessions = unwrap(
      connectMemory(station, csms, { link, identity, ...caseOf(identityCase) }),
    );
    untyped(onCall, sessions[role], "DataTransfer", () => {
      handled.push(identity);
      return new Promise(() => {});
    });
    void untyped(call, sessions[caller], "DataTransfer", { vendorId: "v" });
    await time.advance(0);
    link.disconnect();
    await time.advance(0);
  }
  return { visit, handled, opened };
}

describe("the CSMS of a memory link", () => {
  it.each([
    ["1.6", undefined],
    ["1.6", "insensitive"],
    ["2.0.1", undefined],
    ["2.0.1", "sensitive"],
    ["2.1", "sensitive"],
  ] as const)(
    "shares the message-id history of CP1 with cp1, on %o under identityCase %o",
    async (offer, identityCase) => {
      // cp1 skips m1, which CP1 used.
      expect(await callIds(offer, "csms", "cp1", identityCase)).toStrictEqual(["m1", "m2"]);
    },
  );

  it('keeps the message-id histories of 1.6 cases apart under identityCase "sensitive"', async () => {
    expect(await callIds("1.6", "csms", "cp1", "sensitive")).toStrictEqual(["m1", "m1"]);
    expect(await callIds("1.6", "csms", "CP1", "sensitive")).toStrictEqual(["m1", "m2"]);
  });

  it.each([
    ["1.6", undefined, ["CP1"]],
    ["1.6", "sensitive", ["CP1", "cp1"]],
    ["2.0.1", undefined, ["CP1"]],
    ["2.0.1", "sensitive", ["CP1"]],
  ] as const)(
    "scopes the orphans of CP1 and cp1 by the key, on %o under identityCase %o",
    async (offer, identityCase, handled) => {
      const csms = orphaning(offer, "csms", identityCase);
      await csms.visit("CP1");
      // Refused with a CALLERROR when the orphan of CP1 counts for cp1.
      await csms.visit("cp1");
      expect(csms.handled).toStrictEqual(handled);
      // The events keep the identity as given.
      expect(csms.opened).toStrictEqual(["CP1", "cp1"]);
    },
  );
});

describe("the station of a memory link", () => {
  it.each(["1.6", "2.0.1"] as const)(
    "keys its message-id history by the identity as given, on %o",
    async (offer) => {
      expect(await callIds(offer, "station", "cp1")).toStrictEqual(["m1", "m1"]);
      expect(await callIds(offer, "station", "CP1")).toStrictEqual(["m1", "m2"]);
    },
  );

  it.each(["1.6", "2.0.1"] as const)(
    "keys its orphans by the identity as given, on %o",
    async (offer) => {
      const station = orphaning(offer, "station");
      await station.visit("CP1");
      await station.visit("cp1");
      await station.visit("CP1");
      expect(station.handled).toStrictEqual(["CP1", "cp1"]);
      expect(station.opened).toStrictEqual(["CP1", "cp1", "CP1"]);
    },
  );
});

describe("the identityCase of connectMemory", () => {
  it.each(["upper", "", "Sensitive", true, null, 0])(
    "is refused as %o, with a TypeError, before the link is used",
    (identityCase) => {
      const station = createStation({ offers: [offer16] });
      const csms = createCsms({ offers: [offer16] });
      const link = createMemoryLink();
      expect(() => untyped(connectMemory, station, csms, { link, identityCase })).toThrow(
        new TypeError('The identityCase of a connection is "insensitive" or "sensitive"'),
      );
      expect(link.connected).toBe(true);
      expect(connectMemory(station, csms, { link }).ok).toBe(true);
    },
  );
});
