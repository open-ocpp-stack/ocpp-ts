// Compatibility rules on the requests a session receives: when they run, what a
// handler gets and what is reported.
import { describe, expect, it, vi } from "vite-plus/test";

import type { CompatibilityMode, CompatibilityProfile } from "../src/compatibility/index.js";
import { call, defineOffer, onCall, onEvent, onSend } from "../src/index.js";
import type { Middleware } from "../src/index.js";
import type { OfferInternals } from "../src/rpc/actions.js";
import { MAX_RULE_VALUES } from "../src/rpc/compatibility.js";
import type { OfferCompatibility } from "../src/rpc/compatibility.js";
import { offerInternals } from "../src/rpc/endpoint.js";
import { defineDataTransfer } from "../src/validation/index.js";
import { schemas as schemas16 } from "../src/validation/v16.js";
import { internalsOf, profile, profilesOf, rulesOf } from "./compatibility-offer.js";
import type { Compatibility } from "./compatibility-offer.js";
import { open } from "./compatibility-peer.js";
import type { Json } from "./compatibility-peer.js";
import { isDeepFrozen } from "./deep-frozen.js";
import { reported, untyped } from "./session-peer.js";

const { removeNull, rename } = rulesOf("incoming-request", "BootNotification");

const bootResponse = { status: "Accepted", currentTime: "2026-01-01T00:00:00Z", interval: 60 };
const boot = { chargePointVendor: "Example", chargePointModel: "A" };
const nullBoot = { ...boot, iccid: null };
const iccid = removeNull("/iccid");
const bootOffer = (mode: CompatibilityMode, ...rules: readonly object[]) =>
  internalsOf("1.6", { mode, profiles: [profile("1.6", rules)] });
const error = (code: string) => [4, "a-1", code, "", {}];
const typeFailure = (path: string, code = "TypeConstraintViolation") => ({
  version: "1.6",
  action: "BootNotification",
  kind: "request",
  code,
  diagnostics: expect.arrayContaining([expect.objectContaining({ instancePath: path, code })]),
});
/** As {@link typeFailure}, as an event tells it: without the paths of the peer's payload. */
const toldFailure = (code = "TypeConstraintViolation") => ({
  version: "1.6",
  action: "BootNotification",
  kind: "request",
  code,
  diagnostics: expect.arrayContaining([{ keyword: "type", category: "type", code }]),
});

describe("the compatibility of an offer", () => {
  const profile16 = profile("1.6", [iccid]);
  const offerWith = (compatibility: unknown) => () =>
    untyped(defineOffer, { version: "1.6", binding: "json", schemas: schemas16, compatibility });
  const modes = ["strict", "audit", "apply", undefined] as const;

  it.each<[string, unknown, string]>([
    ["null", null, "The compatibility of an offer must be an object"],
    ["a list", [], "The compatibility of an offer must be an object"],
    ["a mode", "apply", "The compatibility of an offer must be an object"],
    ["false", false, "The compatibility of an offer must be an object"],
    ...["lenient", "toString", null, 1, ["apply"]].map(
      (mode) =>
        [
          `of mode ${JSON.stringify(mode)}`,
          { mode, profiles: [profile16] },
          'The compatibility mode must be one of "strict", "audit", "apply"',
        ] satisfies [string, unknown, string],
    ),
  ])("is refused when it is %s", (_label, compatibility, message) => {
    expect(offerWith(compatibility)).toThrow(new TypeError(message));
  });

  it.each(
    modes.flatMap((mode) =>
      (
        [
          ["no profiles", undefined, "The compatibility profiles must be a list"],
          ["one profile", profile16, "The compatibility profiles must be a list"],
          ["a list-like", { length: 1, 0: profile16 }, "The compatibility profiles must be a list"],
          ["null", [null], "Compatibility profile must be an object"],
          ["a hole", Array.from({ length: 1 }), "Compatibility profile must be an object"],
          [
            "a malformed profile",
            [{ ...profile16, rules: [] }],
            'Compatibility profile "test-profile" rules must be a non-empty list of rules',
          ],
          [
            "a profile of another version",
            [profile("2.0.1", [removeNull("/customData")])],
            'Compatibility profile "test-profile" does not apply to OCPP 1.6',
          ],
          [
            "one id twice",
            [profile16, profile("1.6", [removeNull("/imsi")])],
            'Compatibility profile "test-profile" is given twice',
          ],
        ] as const
      ).map(([label, profiles, message]) => [label, mode, profiles, message] as const),
    ),
  )("refuses %s, whatever the mode (%s)", (_label, mode, profiles, message) => {
    expect(offerWith({ mode, profiles })).toThrow(new TypeError(message));
  });

  it.each(modes)("takes 256 rules in all, and refuses 257, whatever the mode (%s)", (mode) => {
    expect(offerWith({ mode, profiles: profilesOf("1.6", 256) })).not.toThrow();
    expect(offerWith({ mode, profiles: profilesOf("1.6", 257) })).toThrow(
      new TypeError("The compatibility profiles must hold at most 256 rules in all"),
    );
  });

  it("is not part of a strict offer", () => {
    for (const compatibility of [
      undefined,
      { profiles: [profile16] },
      { mode: undefined, profiles: [profile16] },
      { mode: "strict", profiles: [profile16] },
    ] as const) {
      expect(Reflect.ownKeys(internalsOf("1.6", compatibility as Compatibility))).toEqual([
        "version",
        "binding",
        "validator",
        "propertyOf",
        "extensions",
      ]);
    }
  });

  it("is not shown by the offer", () => {
    const offer = defineOffer({
      version: "1.6",
      binding: "json",
      schemas: schemas16,
      compatibility: { mode: "apply", profiles: [profile16] },
    });
    expect(Reflect.ownKeys(offer)).toEqual(["version", "binding"]);
  });

  it("takes several profiles, those of several versions and plain ones", async () => {
    const plain = { id: "plain", appliesTo: { versions: ["2.1", "1.6"] }, rules: [iccid] };
    const offer = internalsOf("1.6", {
      mode: "apply",
      profiles: [profile("1.6", [removeNull("/imsi")]), plain as unknown as CompatibilityProfile],
    });
    const peer = open(offer);
    await peer.receive("BootNotification", nullBoot);
    expect(peer.events[0]?.rules.map(({ profile: id }) => id)).toEqual(["test-profile", "plain"]);
  });

  it("may have no profile, and then changes nothing", async () => {
    const peer = open(internalsOf("1.6", { mode: "apply", profiles: [] }));
    await peer.receive("BootNotification", nullBoot);
    expect(peer.log).toEqual(["invalid-payload"]);
  });

  it("is read once, and copied", async () => {
    const plain = structuredClone(profile16) as unknown as { rules: { path: string }[] };
    const profiles = [plain];
    const reads: string[] = [];
    const once = (name: string, value: unknown) => ({
      enumerable: true,
      get() {
        reads.push(name);
        return value;
      },
    });
    const compatibility = Object.defineProperties(
      {},
      { mode: once("mode", "apply"), profiles: once("profiles", profiles) },
    );
    const options = Object.defineProperties(
      { version: "1.6", binding: "json", schemas: schemas16 },
      { compatibility: once("compatibility", compatibility) },
    );
    const peer = open(offerInternals(untyped(defineOffer, options) as never));
    expect(reads.sort()).toEqual(["compatibility", "mode", "profiles"]);
    profiles.pop();
    plain.rules[0]!.path = "/imsi";
    await peer.receive("BootNotification", nullBoot);
    expect(peer.events[0]?.verdict).toBe("accepted");
  });
});

describe("a refused request that the rules make valid", () => {
  it("is handled normalized in apply, after its event", async () => {
    const peer = open(bootOffer("apply", iccid, rename("/vendor", "chargePointVendor")));
    const requests = peer.handle("BootNotification", bootResponse);
    const payload = { vendor: "Example", chargePointModel: "A", iccid: null };
    await peer.receive("BootNotification", payload);
    expect(requests).toEqual([boot]);
    expect(peer.written).toEqual([[3, "a-1", bootResponse]]);
    expect(peer.log).toEqual(["compatibility", "handler"]);
    expect(peer.events.map(reported)).toEqual([
      {
        type: "compatibility",
        messageType: 2,
        messageId: "a-1",
        action: "BootNotification",
        mode: "apply",
        verdict: "accepted",
        failure: expect.objectContaining({ kind: "request", action: "BootNotification" }),
        rules: [
          { profile: "test-profile", rule: "null", status: "applied", matches: 1 },
          { profile: "test-profile", rule: "rename", status: "applied", matches: 1 },
        ],
      },
    ]);
    expect(peer.captured).toEqual([
      {
        type: "compatibility",
        event: peer.events[0],
        original: payload,
        failure: expect.objectContaining({ kind: "request", action: "BootNotification" }),
        normalized: boot,
      },
    ]);
  });

  it("stays refused in audit, as strict refuses it, and its event says what apply would do", async () => {
    const strict = open(bootOffer("strict", iccid));
    const audit = open(bootOffer("audit", iccid));
    for (const peer of [strict, audit]) {
      const requests = peer.handle("BootNotification", bootResponse);
      await peer.receive("BootNotification", nullBoot);
      expect(requests).toEqual([]);
      expect(peer.written).toEqual([error("TypeConstraintViolation")]);
    }
    expect(strict.log).toEqual(["invalid-payload"]);
    expect(audit.log).toEqual(["compatibility", "invalid-payload"]);
    expect(audit.events.map(reported)).toEqual([
      {
        type: "compatibility",
        messageType: 2,
        messageId: "a-1",
        action: "BootNotification",
        mode: "audit",
        verdict: "accepted",
        failure: toldFailure(),
        rules: [{ profile: "test-profile", rule: "null", status: "would-apply", matches: 1 }],
      },
    ]);
    expect(audit.captured).toEqual([
      {
        type: "compatibility",
        event: audit.events[0],
        original: nullBoot,
        failure: typeFailure("/iccid"),
        normalized: boot,
      },
    ]);
    expect(strict.captured).toEqual([]);
  });

  it("leaves the payloads out of its event, which nothing captures by default", async () => {
    const peer = open(bootOffer("audit", iccid), { capturing: false });
    await peer.receive("BootNotification", nullBoot);
    expect(peer.log).toEqual(["compatibility", "invalid-payload"]);
    for (const peerContent of ["original", "normalized"]) {
      expect(peer.events[0]).not.toHaveProperty(peerContent);
    }
  });

  it.each([
    [
      "throws",
      () => {
        throw new Error("capture");
      },
    ],
    ["rejects", () => Promise.reject(new Error("capture"))],
  ])("is handled when the capture of the offer %s", async (_, capture) => {
    const peer = open({ ...bootOffer("apply", iccid), capture } as OfferInternals, {
      capturing: false,
    });
    const requests = peer.handle("BootNotification", bootResponse);
    await peer.receive("BootNotification", nullBoot);
    expect(requests).toEqual([boot]);
    expect(peer.log).toEqual(["compatibility", "handler"]);
    expect(peer.written).toEqual([[3, "a-1", bootResponse]]);
  });

  it.each(["1.6", "2.0.1", "2.1"] as const)("is taken by a %s station", async (version) => {
    const type = version === "1.6" ? "Soft" : "Immediate";
    const peer = open(
      internalsOf(version, {
        mode: "apply",
        profiles: [profile(version, [rename("/kind", "type", "Reset")])],
      }),
      { role: "station" },
    );
    const requests = peer.handle("Reset", { status: "Accepted" });
    await peer.receive("Reset", { kind: type });
    expect(requests).toEqual([{ type }]);
    expect(peer.written).toEqual([[3, "a-1", { status: "Accepted" }]]);
    expect(peer.events).toHaveLength(1);
  });

  it("is refused when nothing handles it, and reported first", async () => {
    const peer = open(bootOffer("apply", iccid));
    await peer.receive("BootNotification", nullBoot);
    expect(peer.log).toEqual(["compatibility"]);
    expect(peer.events[0]?.verdict).toBe("accepted");
    expect(peer.written).toEqual([error("NotSupported")]);
  });

  it("gets the rules of each profile in the order of the offer, each on what is left", async () => {
    const profiles = [
      profile("1.6", [rename("/a", "b", "BootNotification", "first")], "one"),
      profile(
        "1.6",
        [
          rename("/b", "chargePointVendor", "BootNotification", "second"),
          rename("/a", "c", "BootNotification", "third"),
        ],
        "two",
      ),
    ];
    const peer = open(internalsOf("1.6", { mode: "apply", profiles }));
    const requests = peer.handle("BootNotification", bootResponse);
    await peer.receive("BootNotification", { a: "Example", chargePointModel: "A" });
    expect(requests).toEqual([boot]);
    expect(peer.events[0]?.rules).toEqual([
      { profile: "one", rule: "first", status: "applied", matches: 1 },
      { profile: "two", rule: "second", status: "applied", matches: 1 },
      { profile: "two", rule: "third", status: "skipped", reason: "no-match" },
    ]);
    const reversed = open(internalsOf("1.6", { mode: "apply", profiles: profiles.toReversed() }));
    await reversed.receive("BootNotification", { a: "Example", chargePointModel: "A" });
    expect(reversed.events[0]?.verdict).toBe("refused");
    expect(reversed.captured[0]?.normalized).toEqual({ c: "Example", chargePointModel: "A" });
  });
});

describe("a request that the rules leave invalid", () => {
  it.each(["apply", "audit"] as const)("is refused with its first failure in %s", async (mode) => {
    const peer = open(bootOffer(mode, removeNull("/chargePointVendor")));
    const requests = peer.handle("BootNotification", bootResponse);
    const payload = { ...boot, chargePointVendor: null };
    await peer.receive("BootNotification", payload);
    expect(requests).toEqual([]);
    // What the rule leaves is refused with OccurenceConstraintViolation.
    expect(peer.written).toEqual([error("TypeConstraintViolation")]);
    expect(peer.log).toEqual(["compatibility", "invalid-payload"]);
    expect(peer.events[0]).toMatchObject({
      verdict: "refused",
      failure: toldFailure(),
      rules: [{ status: mode === "apply" ? "applied" : "would-apply", matches: 1 }],
    });
    expect(peer.captured[0]).toMatchObject({
      original: payload,
      failure: typeFailure("/chargePointVendor"),
      normalized: { chargePointModel: "A" },
    });
  });

  it.each(["apply", "audit"] as const)(
    "has no normalized payload when no rule changes it, in %s",
    async (mode) => {
      const payload = { ...boot, vendor: "Other", extra: 1 };
      const offer = bootOffer(mode, iccid, rename("/vendor", "chargePointVendor"));
      const validate = vi.fn(offer.validator.validate);
      const peer = open({ ...offer, validator: { ...offer.validator, validate } });
      await peer.receive("BootNotification", payload);
      // Nothing to validate again.
      expect(validate).toHaveBeenCalledTimes(1);
      expect(peer.written).toEqual([error("FormationViolation")]);
      expect(peer.log).toEqual(["compatibility", "invalid-payload"]);
      const [event] = peer.events;
      expect(event).toMatchObject({ verdict: "refused" });
      expect(peer.captured).toEqual([
        { type: "compatibility", event, original: payload, failure: expect.anything() },
      ]);
      expect(event?.rules).toEqual([
        { profile: "test-profile", rule: "null", status: "skipped", reason: "no-match" },
        { profile: "test-profile", rule: "rename", status: "rejected", reason: "target-exists" },
      ]);
    },
  );

  it("is refused with its first failure when the second validation throws", async () => {
    const offer = bootOffer("apply", iccid);
    let validations = 0;
    const validate = ((...values: Parameters<typeof offer.validator.validate>) => {
      validations += 1;
      if (validations === 2) throw new Error("schema");
      return offer.validator.validate(...values);
    }) as typeof offer.validator.validate;
    const peer = open({ ...offer, validator: { ...offer.validator, validate } });
    const requests = peer.handle("BootNotification", bootResponse);
    await peer.receive("BootNotification", nullBoot);
    expect(validations).toBe(2);
    expect(requests).toEqual([]);
    expect(peer.log).toEqual(["compatibility", "invalid-payload"]);
    expect(peer.events[0]).toMatchObject({ verdict: "refused" });
    expect(peer.captured[0]?.normalized).toEqual(boot);
    expect(peer.written).toEqual([error("TypeConstraintViolation")]);
  });
});

describe("no rule runs", () => {
  /** An offer that tells when its rules are asked for. */
  function watched(offer: OfferInternals) {
    const { compatibility } = offer;
    const review = vi.fn(compatibility!.review);
    return { review, offer: { ...offer, compatibility: { ...compatibility!, review } } };
  }

  it("on a valid request, whatever a rule would change", async () => {
    const payload = { vendorId: "v", data: null };
    const { offer, review } = watched(
      internalsOf("2.0.1", {
        mode: "apply",
        profiles: [profile("2.0.1", [removeNull("/data", "DataTransfer")])],
      }),
    );
    const peer = open(offer);
    const requests = peer.handle("DataTransfer", { status: "Accepted" });
    await peer.receive("DataTransfer", payload);
    expect(requests).toEqual([payload]);
    expect(peer.log).toEqual(["handler"]);
    expect(review).not.toHaveBeenCalled();
  });

  it.each([
    ["an array", [null]],
    ["null", null],
    ["a string", "x"],
  ])("on a payload that is %s", async (_label, payload) => {
    const { offer, review } = watched(bootOffer("apply", iccid));
    const peer = open(offer);
    peer.handle("BootNotification", bootResponse);
    await peer.receive("BootNotification", payload);
    expect(peer.written).toEqual([error("FormationViolation")]);
    expect(peer.events).toEqual([]);
    expect(review).not.toHaveBeenCalled();
  });

  it("on an action the peer may not send", async () => {
    const { offer, review } = watched(bootOffer("apply", removeNull("/type", "Reset")));
    const peer = open(offer);
    await peer.receive("Reset", { type: null });
    expect(peer.written).toEqual([error("NotSupported")]);
    expect(peer.log).toEqual([]);
    expect(review).not.toHaveBeenCalled();
  });

  it("on a request whose id is that of one in flight", async () => {
    const { offer, review } = watched(bootOffer("apply", iccid));
    const peer = open(offer);
    peer.handle("BootNotification", () => new Promise(() => {}));
    await peer.receive("BootNotification", boot);
    await peer.receive("BootNotification", nullBoot);
    expect(peer.written).toEqual([error("GenericError")]);
    expect(review).not.toHaveBeenCalled();
  });

  it("on a SEND", async () => {
    const { offer, review } = watched(
      internalsOf("2.1", {
        mode: "apply",
        profiles: [profile("2.1", [removeNull("/customData", "DataTransfer")])],
      }),
    );
    const peer = open(offer);
    const handler = vi.fn();
    untyped(onSend, peer.session, "NotifyPeriodicEventStream", handler);
    await peer.receive("NotifyPeriodicEventStream", { id: 0, customData: null }, 6);
    expect(peer.log).toEqual(["invalid-payload"]);
    expect(handler).not.toHaveBeenCalled();
    expect(review).not.toHaveBeenCalled();
  });

  it("on a request whose first validation throws", async () => {
    const { offer, review } = watched(bootOffer("apply", iccid));
    const validate = () => {
      throw new Error("schema");
    };
    const peer = open({ ...offer, validator: { ...offer.validator, validate } });
    await peer.receive("BootNotification", nullBoot);
    expect(peer.written).toEqual([error("InternalError")]);
    expect(peer.log).toEqual(["receive-error"]);
    expect(review).not.toHaveBeenCalled();
  });

  it.each([
    ["a strict offer", bootOffer("strict", iccid)],
    ["an offer without compatibility", internalsOf("1.6")],
    ["the rules of another action", bootOffer("apply", removeNull("/iccid", "Heartbeat"))],
    [
      "the rules of the responses",
      bootOffer("apply", { ...iccid, direction: "incoming-response" }),
    ],
  ])("for %s, and no event is emitted", async (_label, offer) => {
    const peer = open(offer);
    const requests = peer.handle("BootNotification", bootResponse);
    await peer.receive("BootNotification", nullBoot);
    expect(requests).toEqual([]);
    expect(peer.log).toEqual(["invalid-payload"]);
    expect(peer.written).toEqual([error("TypeConstraintViolation")]);
  });

  it("on a frame that the codec refuses", async () => {
    const { offer, review } = watched(bootOffer("apply", iccid));
    const peer = open(offer);
    await peer.receiveText(JSON.stringify([2, "", "BootNotification", nullBoot]));
    expect(peer.log).toEqual(["refused-frame"]);
    expect(review).not.toHaveBeenCalled();
  });

  it("on what the session sends", async () => {
    const { offer, review } = watched(
      bootOffer(
        "apply",
        removeNull("/messageId", "DataTransfer", "transfer"),
        removeNull("/interval"),
        { ...removeNull("/interval"), id: "response", direction: "incoming-response" },
      ),
    );
    const peer = open(offer);
    await expect(
      untyped(call, peer.session, "DataTransfer", { vendorId: "v", messageId: null }),
    ).resolves.toMatchObject({ ok: false, error: { kind: "invalid-payload" } });
    peer.handle("BootNotification", { ...bootResponse, interval: null });
    await peer.receive("BootNotification", boot);
    expect(peer.written).toEqual([error("InternalError")]);
    expect(peer.events).toEqual([]);
    expect(review).not.toHaveBeenCalled();
  });

  it("once the connection has ended", async () => {
    const peer = open(bootOffer("apply", iccid));
    onEvent(peer.session, "frame", () => peer.listener.closed());
    await peer.receive("BootNotification", nullBoot);
    expect(peer.log).toEqual([]);
    expect(peer.written).toEqual([]);
  });

  /** `{"a":{"a":…}}`, whose innermost object is at `depth` in the payload. */
  const nested = (depth: number) => '{"a":'.repeat(depth - 1) + "{}" + "}".repeat(depth - 1);
  const deepBoot = (depth: number) =>
    `[2,"a-1","BootNotification",{"chargePointVendor":"Example","chargePointModel":"A",` +
    `"iccid":null,"extra":${nested(depth)}}]`;

  it.each(["strict", "audit", "apply"] as const)(
    "on a payload nested 100,000 deep, which still gets its answer in %s",
    async (mode) => {
      const peer = open(bootOffer(mode, iccid));
      await peer.receiveText(deepBoot(100_000));
      expect(peer.log).toEqual(["invalid-payload"]);
      expect(peer.written).toEqual([error("TypeConstraintViolation")]);
    },
  );

  it.each([
    ["an object at the depth", deepBoot(64), 1],
    ["an object beyond it", deepBoot(65), 0],
    ["a list beyond it", deepBoot(64).replace("{}", "[[]]"), 0],
    ["a scalar beyond it", deepBoot(64).replace("{}", '{"b":1}'), 1],
  ])("beyond the depth of the schema engine: %s", async (_label, raw, events) => {
    const peer = open(bootOffer("apply", iccid));
    await peer.receiveText(raw);
    expect(peer.events).toHaveLength(events);
    expect(peer.written).toEqual([error("TypeConstraintViolation")]);
  });

  const transferOffer = (mode: CompatibilityMode) =>
    internalsOf("2.0.1", {
      mode,
      profiles: [profile("2.0.1", [removeNull("/messageId", "DataTransfer")])],
    });
  /** Three values, and those that `data` holds. */
  const wide = (data: unknown) => ({ vendorId: "v", messageId: null, data });
  describe.each([
    ["lists", (count: number) => Array.from({ length: count }, () => [])],
    ["scalars", (count: number) => Array.from({ length: count }, (_, index) => index)],
    [
      "properties",
      (count: number) =>
        Object.fromEntries(Array.from({ length: count }, (_, index) => [`p${index}`, index])),
    ],
    [
      "values of two levels",
      (count: number) => ["a", Array.from({ length: count - 3 }, () => null), {}],
    ],
  ])("on a payload of more than 50,000 values: %s", (_label, values) => {
    it.each(["audit", "apply"] as const)("in %s", async (mode) => {
      const peer = open(transferOffer(mode));
      const requests = peer.handle("DataTransfer", { status: "Accepted" });
      await peer.receive("DataTransfer", wide(values(49_998)));
      expect(peer.log).toEqual(["invalid-payload"]);
      expect(peer.written).toEqual([error("TypeConstraintViolation")]);
      expect(requests).toEqual([]);

      await peer.receive("DataTransfer", wide(values(49_997)));
      expect(peer.events).toMatchObject([{ mode, verdict: "accepted" }]);
      expect(requests).toHaveLength(mode === "apply" ? 1 : 0);
    });
  });

  const review = (payload: object) =>
    transferOffer("apply").compatibility?.review(
      {
        action: "DataTransfer",
        direction: "incoming-request",
        payload: payload as never,
        // What strict validation says of the null messageId of `wide`.
        failure: { diagnostics: [{ instancePath: "/messageId", keyword: "type" }] } as never,
        propertyOf: () => undefined,
      },
      () => true,
    );

  it("which ends its count there", () => {
    let reads = 0;
    const data = new Proxy(
      Array.from({ length: 1_000_000 }, () => []),
      {
        get(list, key, receiver) {
          if (key !== "length") reads += 1;
          return Reflect.get(list, key, receiver);
        },
      },
    );
    expect(review(wide(data))).toBeUndefined();
    expect(reads).toBeGreaterThan(49_000);
    expect(reads).toBeLessThan(50_010);
  });

  it("which counts no inherited value", () => {
    const inherited = { list: Array.from({ length: 60_000 }, () => 0) };
    const data = Object.setPrototypeOf({ a: 1 }, inherited) as object;
    expect(review(wide(data))?.report.verdict).toBe("accepted");
  });
});

describe(`the rules of a request times its values: ${MAX_RULE_VALUES.toLocaleString("en-US")} at most`, () => {
  // Ten rules: one that removes the null messageId, and nine that match nothing.
  const transferOffer = (mode: CompatibilityMode) =>
    internalsOf("2.0.1", {
      mode,
      profiles: [
        profile("2.0.1", [
          removeNull("/messageId", "DataTransfer", "messageId"),
          ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map((index) =>
            removeNull(`/x${index}`, "DataTransfer", `x${index}`),
          ),
        ]),
      ],
    });
  /** `values` values: three, and a list of `values - 3` scalars. */
  const wide = (values: number) => ({
    vendorId: "v",
    messageId: null,
    data: Array.from({ length: values - 3 }, (_, index) => index),
  });
  const play = async (mode: CompatibilityMode, payload: object) => {
    const peer = open(transferOffer(mode));
    const handled = peer.handle("DataTransfer", { status: "Accepted" });
    await peer.receive("DataTransfer", payload);
    return { peer, handled };
  };

  it.each(["audit", "apply"] as const)("runs them at the budget, in %s", async (mode) => {
    const { peer, handled } = await play(mode, wide(MAX_RULE_VALUES / 10));
    expect(peer.events).toMatchObject([{ mode, verdict: "accepted" }]);
    expect(peer.events[0]?.rules).toHaveLength(10);
    expect(handled).toHaveLength(mode === "apply" ? 1 : 0);
  });

  it.each(["audit", "apply"] as const)(
    "handles a request past it as strict does, in %s",
    async (mode) => {
      const payload = wide(MAX_RULE_VALUES / 10 + 1);
      const strict = await play("strict", payload);
      const { peer, handled } = await play(mode, payload);
      expect(handled).toEqual([]);
      expect(peer.log).toEqual(["compatibility", ...strict.peer.log]);
      expect(peer.written).toEqual(strict.peer.written);
      expect(peer.written).toEqual([error("TypeConstraintViolation")]);
      expect(peer.events).toEqual([
        expect.objectContaining({ mode, verdict: "over-budget", rules: [] }),
      ]);
      expect(peer.events[0]?.failure?.action).toBe("DataTransfer");
      expect(peer.captured).toEqual([
        {
          type: "compatibility",
          event: peer.events[0],
          original: payload,
          failure: expect.objectContaining({
            kind: "request",
            action: "DataTransfer",
            diagnostics: [expect.objectContaining({ instancePath: "/messageId" })],
          }),
        },
      ]);
    },
  );
});

it("names no property of a refused payload that no rule selects", async () => {
  const propertyOf = vi.fn(() => undefined);
  const peer = open({ ...bootOffer("apply", iccid), propertyOf });
  peer.handle("Authorize", { idTagInfo: { status: "Accepted" } });
  await peer.receive("Authorize", { idTag: 7 });
  expect(peer.written).toEqual([error("TypeConstraintViolation")]);
  expect(propertyOf).not.toHaveBeenCalled();
  await peer.receive("BootNotification", { ...nullBoot, extra: 1 });
  expect(propertyOf).toHaveBeenCalled();
});

it("rules that throw leave a request refused as in strict", async () => {
  const review = vi.fn(() => {
    throw new Error("review");
  });
  const compatibility: OfferCompatibility = { review, reviewLongError: () => undefined };
  const peer = open({ ...internalsOf("1.6"), compatibility });
  const requests = peer.handle("BootNotification", bootResponse);
  await peer.receive("BootNotification", nullBoot);
  expect(review).toHaveBeenCalledTimes(1);
  expect(peer.log).toEqual(["invalid-payload"]);
  expect(peer.written).toEqual([error("TypeConstraintViolation")]);
  expect(requests).toEqual([]);
});

describe("what a handler gets", () => {
  const transfer = (...rules: readonly object[]) => ({
    mode: "apply" as const,
    profiles: [profile("2.0.1", rules)],
  });
  const toMessageId = rename("/messageID", "messageId", "DataTransfer");
  const received = { vendorId: "v", messageID: "m", data: { list: [{ kept: 1 }] } };
  const normalized = { vendorId: "v", data: { list: [{ kept: 1 }] }, messageId: "m" };

  it.each([
    ["without middleware", []],
    ["with middleware", [((_context: unknown, next: () => unknown) => next()) as Middleware]],
  ])(
    "is its own to change, and no event or capture shows the change (%s)",
    async (_label, middleware) => {
      const peer = open(internalsOf("2.0.1", transfer(toMessageId)), { middleware });
      const seen: string[] = [];
      onEvent(peer.session, "compatibility", (event) => {
        expect(isDeepFrozen(event)).toBe(true);
        seen.push(JSON.stringify(event));
      });
      const requests = peer.handle("DataTransfer", (request: Json) => {
        const { data } = request as typeof normalized;
        data.list[0]!.kept = 2;
        data.list.push({ kept: 3 });
        delete request["vendorId"];
        return { status: "Accepted" };
      });
      await peer.receive("DataTransfer", received);
      expect(requests).toEqual([{ messageId: "m", data: { list: [{ kept: 2 }, { kept: 3 }] } }]);
      expect(peer.written).toEqual([[3, "a-1", { status: "Accepted" }]]);
      const [event] = peer.events;
      expect(peer.captured).toEqual([
        {
          type: "compatibility",
          event,
          original: received,
          failure: expect.anything(),
          normalized,
        },
      ]);
      expect(isDeepFrozen(peer.captured[0])).toBe(true);
      expect(seen).toEqual([JSON.stringify(event)]);
    },
  );

  it("keeps an own __proto__ and an infinite number", async () => {
    const peer = open(internalsOf("2.0.1", transfer(toMessageId)));
    const requests = peer.handle("DataTransfer", { status: "Accepted" });
    await peer.receiveText(
      '[2,"a-1","DataTransfer",{"vendorId":"v","messageID":"m",' +
        '"data":{"__proto__":{"polluted":true},"n":1e400}}]',
    );
    const data = requests[0]?.["data"] as object;
    expect(Object.getPrototypeOf(data)).toBe(Object.prototype);
    expect(Object.entries(data)).toEqual([
      ["__proto__", { polluted: true }],
      ["n", Infinity],
    ]);
    expect(Object.keys(peer.captured[0]?.normalized?.["data"] as object)).toEqual([
      "__proto__",
      "n",
    ]);
  });

  it("decides of the schema of its response: that of the normalized DataTransfer", async () => {
    const schema = (type: string) => ({
      $schema: "http://json-schema.org/draft-06/schema#",
      type,
    });
    const offer = internalsOf("2.0.1", transfer(toMessageId), {
      dataTransfer: [
        defineDataTransfer({
          vendorId: "v",
          messageId: "m",
          request: schema("object"),
          response: schema("integer"),
        }),
      ],
    });
    const peer = open(offer);
    let data: unknown = "text";
    peer.handle("DataTransfer", () => ({ status: "Accepted", data }));
    await peer.receive("DataTransfer", received);
    expect(peer.written).toEqual([error("InternalError")]);
    data = 1;
    await peer.receive("DataTransfer", received);
    expect(peer.written.at(-1)).toEqual([3, "a-1", { status: "Accepted", data: 1 }]);
    expect(peer.log).toEqual([
      "compatibility",
      "handler",
      "handler-error",
      "compatibility",
      "handler",
    ]);
    // The registries check the normalized request too.
    await peer.receive("DataTransfer", { ...received, data: 1 });
    expect(peer.events.at(-1)).toMatchObject({ verdict: "refused" });
    expect(peer.captured.at(-1)).toMatchObject({ normalized: { data: 1 } });
    expect(peer.log.slice(5)).toEqual(["compatibility", "invalid-payload"]);
  });
});

it("a listener that has a request of the same id handled leaves another one refused", async () => {
  const peer = open(bootOffer("apply", iccid));
  const requests = peer.handle("BootNotification", () => new Promise(() => {}));
  let again = true;
  onEvent(peer.session, "compatibility", () => {
    if (!again) return;
    again = false;
    peer.listener.message(JSON.stringify([2, "a-1", "BootNotification", nullBoot]));
  });
  await peer.receive("BootNotification", { ...nullBoot, chargePointModel: "Other" });
  // The one that came first was admitted before the event.
  expect(requests).toEqual([{ ...boot, chargePointModel: "Other" }]);
  expect(peer.written).toEqual([error("GenericError")]);
});

it.each([
  ["another request", { ...nullBoot, chargePointModel: "Other" }, [error("GenericError")]],
  ["the same request", nullBoot, []],
])(
  "a listener that registers the handler and has %s of the id handled has one handled",
  async (_, request, written) => {
    const peer = open(bootOffer("apply", iccid));
    const requests: unknown[] = [];
    let again = true;
    onEvent(peer.session, "compatibility", () => {
      if (!again) return;
      again = false;
      requests.push(peer.handle("BootNotification", () => new Promise(() => {})));
      peer.listener.message(JSON.stringify([2, "a-1", "BootNotification", nullBoot]));
    });
    await peer.receive("BootNotification", request);
    expect(requests).toEqual([[boot]]);
    expect(peer.written).toEqual(written);
  },
);

it("a listener that has the same request handled leaves its copy ignored", async () => {
  const peer = open(bootOffer("apply", iccid));
  const requests = peer.handle("BootNotification", () => new Promise(() => {}));
  const copies: unknown[] = [];
  onEvent(peer.session, "duplicate-call", ({ messageId }) => copies.push(messageId));
  let again = true;
  onEvent(peer.session, "compatibility", () => {
    if (!again) return;
    again = false;
    peer.listener.message(JSON.stringify([2, "a-1", "BootNotification", nullBoot]));
  });
  await peer.receive("BootNotification", nullBoot);
  expect(requests).toEqual([boot]);
  expect(copies).toEqual(["a-1"]);
  expect(peer.written).toEqual([]);
});

it("a listener that ends the connection leaves the request unhandled", async () => {
  const peer = open(bootOffer("apply", iccid));
  const requests = peer.handle("BootNotification", bootResponse);
  onEvent(peer.session, "compatibility", () => peer.listener.closed());
  await peer.receive("BootNotification", nullBoot);
  expect(peer.events).toHaveLength(1);
  expect(requests).toEqual([]);
  expect(peer.written).toEqual([]);
});

describe("a listener of the event changes the handlers of the request it tells of", () => {
  it("which is not supported once it has removed its handler", async () => {
    const peer = open(bootOffer("apply", iccid));
    const handler = vi.fn(() => bootResponse);
    const remove = untyped(onCall, peer.session, "BootNotification", handler) as () => void;
    onEvent(peer.session, "compatibility", remove);
    await peer.receive("BootNotification", nullBoot);
    expect(peer.events).toMatchObject([{ verdict: "accepted" }]);
    expect(handler).not.toHaveBeenCalled();
    expect(peer.written).toEqual([error("NotSupported")]);
  });

  it("which is handled, normalized, once it has registered one", async () => {
    const peer = open(bootOffer("apply", iccid));
    let requests: Json[] = [];
    onEvent(peer.session, "compatibility", () => {
      requests = peer.handle("BootNotification", bootResponse);
    });
    await peer.receive("BootNotification", nullBoot);
    expect(requests).toEqual([boot]);
    expect(peer.log).toEqual(["compatibility", "handler"]);
    expect(peer.written).toEqual([[3, "a-1", bootResponse]]);
  });
});
