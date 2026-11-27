// The compatibility of one connection: what replaces the profiles and the mode
// of an offer for it alone, as a CSMS that serves stations of several kinds on
// one endpoint needs.
import { describe, expect, it } from "vite-plus/test";

import type { CompatibilityProfile } from "../src/compatibility/index.js";
import { createCsms, createStation, defineOffer, onCall, onEvent } from "../src/index.js";
import type { CapturedContent, CompatibilityOptions, Role } from "../src/index.js";
import { connectMemory, createMemoryLink } from "../src/transports/memory.js";
import { schemas as schemas16 } from "../src/validation/v16.js";
import { schemas as schemas201 } from "../src/validation/v201.js";
import { profile, profilesOf, rulesOf } from "./compatibility-offer.js";
import { untyped, unwrap } from "./session-peer.js";

const at = "2026-01-01T00:00:00Z";
const boot = { chargePointVendor: "Example", chargePointModel: "A" };
const bootResponse = { status: "Accepted", currentTime: at, interval: 60 };
const boots = rulesOf("incoming-request", "BootNotification");
// What the offer accepts, and what another kind of station sends.
const nullIccid = { ...boot, iccid: null };
const misspelled = { ...boot, Iccid: "1" };
const byOffer = profile("1.6", [boots.removeNull("/iccid")], "offer-profile");
const byConnection = profile("1.6", [boots.rename("/Iccid", "iccid")], "connection-profile");

const plain16 = defineOffer({ version: "1.6", binding: "json", schemas: schemas16 });

function offerWith(
  profiles: readonly CompatibilityProfile[],
  capture?: (content: CapturedContent) => void,
) {
  return defineOffer({
    version: "1.6",
    binding: "json",
    schemas: schemas16,
    compatibility: { mode: "apply", profiles },
    ...(capture && { capture }),
  });
}

type Override = { readonly station?: CompatibilityOptions; readonly csms?: CompatibilityOptions };

/**
 * Connects `station` and `csms`, and gives what the side `role` hands its
 * handler and reports of the CALLs written to it as they are, with the type of
 * each answer.
 */
function connection(
  station: ReturnType<typeof createStation>,
  csms: ReturnType<typeof createCsms>,
  role: Role,
  identity: string,
  compatibility?: Override,
) {
  const replies = new Map<string, (frame: readonly unknown[]) => void>();
  const link = createMemoryLink({
    intercept: (frame) => {
      if (frame.from === role) {
        const parsed = JSON.parse(frame.raw) as unknown[];
        replies.get(parsed[1] as string)?.(parsed);
      }
      return { kind: "deliver" };
    },
  });
  const sessions = unwrap(
    connectMemory(station, csms, { identity, link, ...(compatibility && { compatibility }) }),
  );
  const session = sessions[role];
  const handled: unknown[] = [];
  const events: { readonly verdict: string; readonly profiles: readonly string[] }[] = [];
  untyped(onEvent, session, "compatibility", (event: CompatibilityEvent) => {
    events.push({ verdict: event.verdict, profiles: event.rules.map((rule) => rule.profile) });
  });
  const peer = link[role === "csms" ? "station" : "csms"];
  return {
    handled,
    events,
    handle(action: string, response: object) {
      untyped(onCall, session, action, (payload: unknown) => {
        handled.push(payload);
        return response;
      });
    },
    /** The type of the answer to a CALL that the peer writes as it is. */
    async receive(action: string, payload: object): Promise<number> {
      const id = `${identity}-${handled.length}-${events.length}-${replies.size}`;
      const answered = new Promise<readonly unknown[]>((resolve) => replies.set(id, resolve));
      await peer.write(JSON.stringify([2, id, action, payload]));
      return (await answered)[0] as number;
    },
  };
}

type CompatibilityEvent = {
  readonly verdict: string;
  readonly rules: readonly { readonly profile: string }[];
};

const RESULT = 3;
const ERROR = 4;

describe("the compatibility of a connection", () => {
  it("replaces that of the offer for its connection only, on one endpoint", async () => {
    const station = createStation({ offers: [plain16] });
    const csms = createCsms({ offers: [offerWith([byOffer])] });
    const play = async (identity: string, compatibility?: Override) => {
      const side = connection(station, csms, "csms", identity, compatibility);
      side.handle("BootNotification", bootResponse);
      const answers = [
        await side.receive("BootNotification", nullIccid),
        await side.receive("BootNotification", misspelled),
      ];
      return { answers, handled: side.handled, events: side.events };
    };

    const own = await play("own-policy", {
      csms: { mode: "apply", profiles: [byConnection] },
    });
    const offered = await play("offer-policy");
    const strict = await play("strict-policy", { csms: { profiles: [byConnection] } });

    expect(own).toEqual({
      answers: [ERROR, RESULT],
      handled: [{ ...boot, iccid: "1" }],
      events: [
        { verdict: "refused", profiles: ["connection-profile"] },
        { verdict: "accepted", profiles: ["connection-profile"] },
      ],
    });
    expect(offered).toEqual({
      answers: [RESULT, ERROR],
      handled: [boot],
      events: [
        { verdict: "accepted", profiles: ["offer-profile"] },
        { verdict: "refused", profiles: ["offer-profile"] },
      ],
    });
    // The mode of the override is strict by default, not that of the offer.
    expect(strict).toEqual({ answers: [ERROR, ERROR], handled: [], events: [] });
  });

  it("takes rules on an offer that has none", async () => {
    const side = connection(
      createStation({ offers: [plain16] }),
      createCsms({ offers: [plain16] }),
      "csms",
      "no-offer-profile",
      { csms: { mode: "apply", profiles: [byConnection] } },
    );
    side.handle("BootNotification", bootResponse);
    await expect(side.receive("BootNotification", misspelled)).resolves.toBe(RESULT);
    expect(side.handled).toEqual([{ ...boot, iccid: "1" }]);
  });

  it("is given to the capture of the offer, which stays", async () => {
    const captured: CapturedContent[] = [];
    const csms = createCsms({
      offers: [offerWith([byOffer], (content) => captured.push(content))],
    });
    const side = connection(createStation({ offers: [plain16] }), csms, "csms", "captured", {
      csms: { mode: "audit", profiles: [byConnection] },
    });
    side.handle("BootNotification", bootResponse);
    await expect(side.receive("BootNotification", misspelled)).resolves.toBe(ERROR);
    expect(captured).toEqual([
      {
        type: "compatibility",
        event: expect.objectContaining({
          mode: "audit",
          verdict: "accepted",
          rules: [expect.objectContaining({ profile: "connection-profile" })],
        }),
        original: misspelled,
        failure: expect.anything(),
        normalized: { ...boot, iccid: "1" },
      },
    ]);
  });

  it("is that of the station too, for what the station receives", async () => {
    const availability = rulesOf("incoming-request", "ChangeAvailability");
    const typo = profile("1.6", [availability.rename("/Type", "type")], "station-profile");
    const request = { connectorId: 0, Type: "Operative" };
    const play = async (identity: string, compatibility?: Override) => {
      const side = connection(
        createStation({ offers: [plain16] }),
        createCsms({ offers: [plain16] }),
        "station",
        identity,
        compatibility,
      );
      side.handle("ChangeAvailability", { status: "Accepted" });
      return [await side.receive("ChangeAvailability", request), side.handled] as const;
    };
    await expect(
      play("station-policy", { station: { mode: "apply", profiles: [typo] } }),
    ).resolves.toEqual([RESULT, [{ connectorId: 0, type: "Operative" }]]);
    await expect(play("no-policy")).resolves.toEqual([ERROR, []]);
    // An override of the CSMS leaves the station as its offer says.
    await expect(
      play("csms-policy", { csms: { mode: "apply", profiles: [typo] } }),
    ).resolves.toEqual([ERROR, []]);
  });
});

describe("a malformed compatibility of a connection", () => {
  const station = createStation({ offers: [plain16] });
  const csms = createCsms({ offers: [offerWith([byOffer])] });
  const of201 = profile("2.0.1", [rulesOf("incoming-request", "Heartbeat").removeNull("/x")]);

  it.each<[string, unknown, string]>([
    ["not an object", "apply", "The compatibility of a connection must be an object"],
    ["a list", [], "The compatibility of a connection must be an object"],
    [
      "a side in another case",
      { CSMS: { mode: "apply", profiles: [byConnection] } },
      'The compatibility of a connection has an unknown property "CSMS"',
    ],
    [
      "a side that is not one",
      { csms: undefined, server: { mode: "apply", profiles: [byConnection] } },
      'The compatibility of a connection has an unknown property "server"',
    ],
    [
      "null for a side",
      { csms: null },
      "The compatibility of the csms of a connection must be an object",
    ],
    [
      "a bad mode",
      { station: { mode: "lenient", profiles: [] } },
      'The compatibility mode must be one of "strict", "audit", "apply"',
    ],
    ["no profiles", { csms: { mode: "apply" } }, "The compatibility profiles must be a list"],
    [
      "one id twice",
      { csms: { profiles: [byConnection, byConnection] } },
      'Compatibility profile "connection-profile" is given twice',
    ],
    [
      "a profile of another version",
      { csms: { mode: "apply", profiles: [of201] } },
      'Compatibility profile "test-profile" does not apply to OCPP 1.6',
    ],
    [
      "a profile that defineCompatibilityProfile refuses",
      { csms: { profiles: [{ ...byConnection, appliesTo: { versions: ["1.5"] } }] } },
      'Compatibility profile "connection-profile" appliesTo versions has "1.5": compatibility rules are for OCPP 1.6, 2.0.1 and 2.1',
    ],
  ])("is refused when it is %s, and leaves the link free", (_label, compatibility, message) => {
    const link = createMemoryLink();
    expect(() => untyped(connectMemory, station, csms, { link, compatibility })).toThrow(
      new TypeError(message),
    );
    expect(connectMemory(station, csms, { link }).ok).toBe(true);
  });

  it.each(["station", "csms"] as const)(
    "takes 256 rules in all for the %s, and refuses 257",
    (role) => {
      const accepted = { [role]: { mode: "apply", profiles: profilesOf("1.6", 256) } };
      expect(connectMemory(station, csms, { compatibility: accepted }).ok).toBe(true);
      const link = createMemoryLink();
      const refused = { [role]: { mode: "apply", profiles: profilesOf("1.6", 257) } };
      expect(() => untyped(connectMemory, station, csms, { link, compatibility: refused })).toThrow(
        new TypeError("The compatibility profiles must hold at most 256 rules in all"),
      );
      expect(connectMemory(station, csms, { link }).ok).toBe(true);
    },
  );

  it("is checked against the version negotiated", () => {
    const both = createCsms({
      offers: [
        offerWith([byOffer]),
        defineOffer({ version: "2.0.1", binding: "json", schemas: schemas201 }),
      ],
    });
    const compatibility = { csms: { mode: "apply" as const, profiles: [of201] } };
    expect(() => connectMemory(station, both, { compatibility })).toThrow(
      new TypeError('Compatibility profile "test-profile" does not apply to OCPP 1.6'),
    );
    const modern = createStation({
      offers: [defineOffer({ version: "2.0.1", binding: "json", schemas: schemas201 })],
    });
    expect(connectMemory(modern, both, { compatibility }).ok).toBe(true);
  });

  // A station with no version of the CSMS: negotiation fails.
  const stranger = createStation({
    offers: [defineOffer({ version: "2.0.1", binding: "json", schemas: schemas201 })],
  });

  it.each<[string, unknown, string]>([
    [
      "a bad mode",
      { csms: { mode: "lenient" } },
      'The compatibility mode must be one of "strict", "audit", "apply"',
    ],
    ["no profiles", { station: { mode: "apply" } }, "The compatibility profiles must be a list"],
    [
      "one id twice",
      { csms: { profiles: [byConnection, byConnection] } },
      'Compatibility profile "connection-profile" is given twice',
    ],
    [
      "a profile that defineCompatibilityProfile refuses",
      { csms: { profiles: [{ ...byConnection, appliesTo: { versions: ["1.5"] } }] } },
      'Compatibility profile "connection-profile" appliesTo versions has "1.5": compatibility rules are for OCPP 1.6, 2.0.1 and 2.1',
    ],
  ])("is refused when it is %s, before negotiation", (_label, compatibility, message) => {
    expect(() => untyped(connectMemory, stranger, csms, { compatibility })).toThrow(
      new TypeError(message),
    );
  });

  it("leaves the version to negotiation when it fails", () => {
    const compatibility = { csms: { mode: "apply" as const, profiles: [of201] } };
    const connected = connectMemory(stranger, csms, { compatibility });
    expect(connected.ok).toBe(false);
    expect(connected.ok || connected.error.kind).toBe("no-common-offer");
  });
});
