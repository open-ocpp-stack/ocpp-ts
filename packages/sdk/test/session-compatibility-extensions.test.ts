// The compatibility rules of an offer beside its extension registries, and beside
// the messages of other versions.
import { describe, expect, it } from "vite-plus/test";

import { defineCompatibilityProfile } from "../src/compatibility/index.js";
import type { CompatibilityMode, CompatibilityProfile } from "../src/compatibility/index.js";
import {
  call,
  connectMemory,
  createCsms,
  createStation,
  defineOffer,
  onCall,
  onEvent,
} from "../src/index.js";
import type { Result, Role } from "../src/index.js";
import { actionCatalog } from "../src/model/index.js";
import {
  createValidator,
  defineAction,
  defineCustomData,
  defineDataTransfer,
} from "../src/validation/index.js";
import type { ValidationExtensions } from "../src/validation/index.js";
import { schemas as schemas16 } from "../src/validation/v16.js";
import { schemas as schemas201 } from "../src/validation/v201.js";
import { schemas as schemas21 } from "../src/validation/v21.js";
import { internalsOf, profile, rulesOf } from "./compatibility-offer.js";
import { open } from "./compatibility-peer.js";
import { untyped, unwrap } from "./session-peer.js";

const editions = ["1.6", "2.0.1", "2.1"] as const;
const modern = ["2.0.1", "2.1"] as const;
type Edition = (typeof editions)[number];
const modes = ["strict", "apply"] as const;
const schemaSets = { "1.6": schemas16, "2.0.1": schemas201, "2.1": schemas21 };

// Copied before any offer of this file exists.
const vendored = structuredClone(schemaSets);
const catalog = structuredClone(actionCatalog);

const requests = rulesOf("incoming-request", "DataTransfer");
const responses = rulesOf("incoming-response", "DataTransfer");
const toMessageId = requests.rename("/messageID", "messageId");

/** Text of at most `maxLength` characters: the registries differ by it. */
const text = (maxLength: number) => ({
  $schema: "http://json-schema.org/draft-06/schema#",
  type: "string",
  maxLength,
});
const object = (property: string, maxLength: number) => ({
  $schema: "http://json-schema.org/draft-06/schema#",
  type: "object",
  properties: { [property]: { type: "string", maxLength } },
  required: [property],
  additionalProperties: false,
});

/** Registries of the same names, whose requests and responses have these limits. */
const registries = (request: number, response: number) => ({
  actions: [
    defineAction({
      action: "VendorPing",
      request: object("at", request),
      response: object("ok", response),
      routes: [{ sender: "csms", receiver: "station" }],
    }),
  ],
  dataTransfer: [
    defineDataTransfer({
      vendorId: "v",
      messageId: "m",
      request: text(request),
      response: text(response),
    }),
  ],
});

/** Rules for what both sides receive. */
const compatibilityOf = (version: Edition, mode: CompatibilityMode) => ({
  mode,
  profiles: [profile(version, [toMessageId, responses.removeNull("/data")])],
});

const optionsOf = (
  version: Edition,
  mode: CompatibilityMode,
  extensions?: ValidationExtensions,
) => ({
  version,
  binding: "json",
  schemas: schemaSets[version],
  extensions,
  compatibility: compatibilityOf(version, mode),
});

/** A station and a CSMS that have each registered the same names their own way. */
function connect(version: Edition, mode: CompatibilityMode) {
  const offer = (extensions: ValidationExtensions) =>
    untyped(defineOffer, optionsOf(version, mode, extensions)) as never;
  const { station, csms } = unwrap(
    connectMemory(
      createStation({ offers: [offer(registries(2, 4))] }),
      createCsms({ offers: [offer(registries(4, 2))] }),
    ),
  ) as { station: object; csms: object };
  const events: string[] = [];
  for (const session of [station, csms]) {
    untyped(onEvent, session, "compatibility", (event: { action: string }) => {
      events.push(event.action);
    });
  }
  return {
    events,
    answer: (action: string, response: object) =>
      untyped(onCall, station, action, () => response) as () => void,
    call: (action: string, request: object) =>
      untyped(call, csms, action, request) as Promise<Result<unknown, unknown>>,
  };
}

describe.each(editions.flatMap((version) => modes.map((mode) => ({ version, mode }))))(
  "on $version in $mode, the registries of two endpoints",
  ({ version, mode }) => {
    const lengthCode = "PropertyConstraintViolation";
    const failure = (kind: string) => ({
      ok: false,
      error: { kind, failure: { code: lengthCode } },
    });

    it.each([
      {
        action: "VendorPing",
        request: (at: string) => ({ at }),
        response: (ok: string) => ({ ok }),
      },
      {
        action: "DataTransfer",
        request: (data: string) => ({ vendorId: "v", messageId: "m", data }),
        response: (data: string) => ({ status: "Accepted", data }),
      },
    ])("each check $action on their own side", async ({ action, request, response }) => {
      const pair = connect(version, mode);
      let remove = pair.answer(action, response("ok"));
      await expect(pair.call(action, request("ab"))).resolves.toEqual({
        ok: true,
        value: response("ok"),
      });
      // The CSMS sends it, and the registry of the station refuses it.
      await expect(pair.call(action, request("abc"))).resolves.toMatchObject({
        ok: false,
        error: { kind: "remote", code: lengthCode },
      });
      // That of the CSMS does.
      await expect(pair.call(action, request("abcde"))).resolves.toMatchObject(
        failure("invalid-payload"),
      );
      remove();
      remove = pair.answer(action, response("okay"));
      await expect(pair.call(action, request("ab"))).resolves.toMatchObject(
        failure("invalid-response"),
      );
      remove();
      pair.answer(action, response("too long"));
      await expect(pair.call(action, request("ab"))).resolves.toMatchObject({
        error: { kind: "remote", code: "InternalError" },
      });
      // Those of DataTransfer have rules: the only events, on refused payloads.
      expect(new Set(pair.events)).toEqual(
        new Set(mode === "apply" && action === "DataTransfer" ? [action] : []),
      );
    });

    it("stay out of the other offers, and of the validators created later", async () => {
      const pair = connect(version, mode);
      pair.answer("VendorPing", { ok: "ok" });
      expect((await pair.call("VendorPing", { at: "ab" })).ok).toBe(true);

      const later = createValidator({
        version,
        schemas: schemaSets[version],
      } as unknown as Parameters<typeof createValidator<"1.6">>[0]);
      expect(untyped(later.validate, "VendorPing", "request", { at: "ab" })).toMatchObject({
        ok: false,
        error: { code: "NotImplemented" },
      });
      const transfer = { vendorId: "v", messageId: "m", data: "any length" };
      expect(later.validate("DataTransfer", "request", transfer)).toMatchObject({ ok: true });

      for (const extensions of [undefined, {}, { actions: [], dataTransfer: [] }]) {
        const compatibility = compatibilityOf(version, mode);
        const station = open(internalsOf(version, compatibility, extensions), { role: "station" });
        expect(() => station.handle("VendorPing", {})).toThrow(TypeError);
        await station.receive("VendorPing", { at: "ab" });
        const handled = station.handle("DataTransfer", { status: "Accepted" });
        await station.receive("DataTransfer", transfer);
        expect(handled).toEqual([transfer]);
        expect(station.written).toEqual([
          [4, "a-1", "NotImplemented", "", {}],
          [3, "a-1", { status: "Accepted" }],
        ]);
        expect(station.events).toEqual([]);
      }
    });

    it("leave the vendored schemas and the catalog as they were", async () => {
      const pair = connect(version, mode);
      pair.answer("VendorPing", { ok: "ok" });
      await pair.call("VendorPing", { at: "ab" });
      const station = open(internalsOf(version, compatibilityOf(version, mode), registries(2, 4)), {
        role: "station",
      });
      station.handle("DataTransfer", { status: "Accepted" });
      await station.receive("DataTransfer", { vendorId: "v", messageID: "m", data: "ab" });
      expect(station.log.at(-1)).toBe(mode === "apply" ? "handler" : "invalid-payload");
      expect(schemaSets).toEqual(vendored);
      expect(actionCatalog).toEqual(catalog);
    });
  },
);

describe.each(editions)("on %s, an invalid vendor payload", (version) => {
  it.each([{}, { at: null }, { at: "abc" }, { At: "ab" }, { at: "ab", extra: 1 }])(
    "is refused in apply as in strict: %j",
    async (payload) => {
      const [strict, apply] = await Promise.all(
        modes.map(async (mode) => {
          const compatibility = compatibilityOf(version, mode);
          const station = open(internalsOf(version, compatibility, registries(2, 4)), {
            role: "station",
          });
          const handled = station.handle("VendorPing", { ok: "ok" });
          await station.receive("VendorPing", payload);
          expect(handled).toEqual([]);
          return station;
        }),
      );
      expect(strict?.written).toEqual([[4, "a-1", expect.any(String), "", {}]]);
      expect(apply?.written).toEqual(strict?.written);
      expect(apply?.log).toEqual(["invalid-payload"]);
    },
  );

  it.each(["incoming-request", "incoming-response"] as const)(
    "has no rule: a profile that names its action is refused (%s)",
    (direction) => {
      const plain = {
        id: "p",
        appliesTo: { versions: [version] },
        rules: [rulesOf(direction, "VendorPing").removeNull("/at")],
      };
      const message = `action "VendorPing" is not an OCPP ${version} CALL action`;
      expect(() => untyped(defineCompatibilityProfile, plain)).toThrow(message);
      for (const mode of modes) {
        const profiles = [plain as unknown as CompatibilityProfile];
        const define = () => internalsOf(version, { mode, profiles }, registries(2, 4));
        expect(define).toThrow(TypeError);
        expect(define).toThrow(message);
      }
    },
  );
});

describe("a normalized payload is checked by the registries of its own offer", () => {
  it.each(
    editions.flatMap((version) =>
      modes.map((mode) => ({ version, mode, received: { vendorId: "v", messageID: "m" } })),
    ),
  )("DataTransfer, on $version in $mode", async ({ version, mode, received }) => {
    const answers = [2, 4].map(async (limit) => {
      const compatibility = compatibilityOf(version, mode);
      const csms = open(internalsOf(version, compatibility, registries(limit, 4)));
      const handled = csms.handle("DataTransfer", { status: "Accepted" });
      await csms.receive("DataTransfer", { ...received, data: "abc" });
      return { handled, verdicts: csms.events.map(({ verdict }) => verdict), log: csms.log };
    });
    const [tight, loose] = await Promise.all(answers);
    const apply = mode === "apply";
    expect(tight).toEqual({
      handled: [],
      verdicts: apply ? ["refused"] : [],
      log: [...(apply ? ["compatibility"] : []), "invalid-payload"],
    });
    expect(loose).toEqual({
      handled: apply ? [{ vendorId: "v", messageId: "m", data: "abc" }] : [],
      verdicts: apply ? ["accepted"] : [],
      log: apply ? ["compatibility", "handler"] : ["invalid-payload"],
    });
  });

  it.each(modern)("data that a rule of %s changes", async (version) => {
    const compatibility = {
      mode: "apply" as const,
      profiles: [profile(version, [requests.rename("/data/At", "at")])],
    };
    const answers = [2, 4].map(async (limit) => {
      const request = object("at", limit);
      const dataTransfer = [defineDataTransfer({ vendorId: "v", request })];
      const csms = open(internalsOf(version, compatibility, { dataTransfer }));
      const handled = csms.handle("DataTransfer", { status: "Accepted" });
      await csms.receive("DataTransfer", { vendorId: "v", data: { At: "abc" } });
      return handled;
    });
    expect(await Promise.all(answers)).toEqual([[], [{ vendorId: "v", data: { at: "abc" } }]]);
  });

  it.each(modern)("customData, on %s", async (version) => {
    const { rename } = rulesOf("incoming-request", "Heartbeat");
    const compatibility = {
      mode: "apply" as const,
      profiles: [profile(version, [rename("/CustomData", "customData")])],
    };
    const answers = [2, 4, undefined].map(async (limit) => {
      const customData =
        limit === undefined
          ? []
          : [
              defineCustomData({
                vendorId: "v",
                schema: {
                  $schema: "http://json-schema.org/draft-06/schema#",
                  properties: { note: { type: "string", maxLength: limit } },
                },
              }),
            ];
      const csms = open(internalsOf(version, compatibility, { customData }));
      const handled = csms.handle("Heartbeat", { currentTime: "2026-01-01T00:00:00Z" });
      await csms.receive("Heartbeat", { CustomData: { vendorId: "v", note: "abc" } });
      return [csms.events[0]?.verdict, handled.length];
    });
    expect(await Promise.all(answers)).toEqual([
      ["refused", 0],
      ["accepted", 1],
      ["accepted", 1],
    ]);
  });
});

describe("the messages of another version", () => {
  const boot16 = { chargePointVendor: "Example", chargePointModel: "A" };
  const boot2 = {
    reason: "PowerUp",
    chargingStation: { vendorName: "Example", model: "A" },
  };
  const start16 = {
    connectorId: 1,
    idTag: "tag",
    meterStart: 0,
    timestamp: "2026-01-01T00:00:00Z",
  };
  const event2 = {
    eventType: "Started",
    timestamp: "2026-01-01T00:00:00Z",
    triggerReason: "Authorized",
    seqNo: 0,
    transactionInfo: { transactionId: "t-1" },
  };
  const offerOf = (version: Edition, mode: CompatibilityMode, rules: readonly object[]) =>
    internalsOf(version, { mode, profiles: [profile(version, rules)] });

  it.each<[Edition, Role, string, object]>([
    ["2.0.1", "csms", "StartTransaction", start16],
    ["2.1", "csms", "StartTransaction", start16],
    ["2.0.1", "station", "RemoteStartTransaction", { idTag: "tag" }],
    ["2.1", "station", "RemoteStartTransaction", { idTag: "tag" }],
    ["1.6", "csms", "TransactionEvent", event2],
    ["1.6", "station", "RequestStartTransaction", { idToken: { idToken: "t", type: "Local" } }],
    ["2.0.1", "csms", "NotifySettlement", { pspRef: "p", status: "Settled" }],
  ])("on %s, a %s gets the unknown %s, as in strict", async (version, role, action, payload) => {
    for (const mode of modes) {
      const peer = open(offerOf(version, mode, [toMessageId]), { role });
      expect(() => peer.handle(action, {})).toThrow(TypeError);
      await peer.receive(action, payload);
      expect(peer.written).toEqual([[4, "a-1", "NotImplemented", "", {}]]);
      expect(peer.log).toEqual([]);
    }
  });

  it.each<[Edition, object]>([
    ["1.6", boot2],
    ["2.0.1", boot16],
    ["2.1", boot16],
  ])("a BootNotification of the others is refused on %s as in strict", async (version, payload) => {
    const boot = rulesOf("incoming-request", "BootNotification");
    const play = async (mode: CompatibilityMode, rule: object) => {
      const peer = open(offerOf(version, mode, [rule]));
      const handled = peer.handle("BootNotification", {});
      await peer.receive("BootNotification", payload);
      expect(handled).toEqual([]);
      return peer;
    };
    const strict = await play("strict", toMessageId);
    expect(strict.written).toEqual([[4, "a-1", expect.stringMatching(/Violation$/), "", {}]]);
    // Without a rule for the action, nothing more happens.
    const other = await play("apply", toMessageId);
    expect([other.written, other.log]).toEqual([strict.written, ["invalid-payload"]]);
    // With one, it finds nothing of its version to change.
    const own = await play("apply", boot.removeNull("/customData"));
    expect([own.written, own.log]).toEqual([strict.written, ["compatibility", "invalid-payload"]]);
    expect(own.events[0]).toMatchObject({
      verdict: "refused",
      rules: [{ status: "skipped", reason: "no-match" }],
    });
    expect(own.captured).toEqual([
      {
        type: "compatibility",
        event: own.events[0],
        original: payload,
        failure: expect.anything(),
      },
    ]);
  });

  it.each(
    editions.flatMap((version) =>
      editions.filter((other) => other !== version).map((other) => ({ version, other })),
    ),
  )("have no rule: a profile for $other is refused by an offer of $version", (pair) => {
    const given = profile(pair.other, [
      rulesOf("incoming-request", "BootNotification").removeNull("/reason"),
    ]);
    for (const mode of ["strict", "audit", "apply"] as const) {
      expect(() => internalsOf(pair.version, { mode, profiles: [given] })).toThrow(
        new TypeError(
          `Compatibility profile "test-profile" does not apply to OCPP ${pair.version}`,
        ),
      );
    }
  });
});
