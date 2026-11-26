// The four SDK invariants of the specification ("SDK invariants"), each checked
// across the paths and editions it covers rather than on one case, through the
// entry points of the package, but for the inventory that one check compares.
import fc from "fast-check";
import { describe, expect, it } from "vite-plus/test";

import { defineCompatibilityProfile } from "../src/compatibility/index.js";
import type { CompatibilityProfile } from "../src/compatibility/index.js";
// Internal, for one check only: that the sweep below covers the inventory.
import { PROTECTED_PATHS, SAMPLED_VALUES } from "../src/compatibility/protected.js";
import {
  call,
  callError,
  createCsms,
  createStation,
  createWireInspector,
  defineOffer,
  onCall,
  onEvent,
  onSend,
  send,
  submit,
} from "../src/index.js";
import type {
  CapturedContent,
  CompatibilityOptions,
  HandlerContext,
  Middleware,
  Offer,
  Role,
  SessionEvent,
} from "../src/index.js";
import { createSeededIds, createVirtualTime } from "../src/testing/index.js";
import { connectMemory, createMemoryLink } from "../src/transports/memory.js";
import { schemas as schemas16 } from "../src/validation/v16.js";
import { schemas as schemas201 } from "../src/validation/v201.js";
import { schemas as schemas21 } from "../src/validation/v21.js";
import { PROPERTY_TEST_TIMEOUT, assertAsyncProperty } from "./property-settings.js";
import { eventTypes } from "./rpc-integration-pair.js";
import { untyped, unwrap } from "./session-peer.js";

const editions = ["1.6", "2.0.1", "2.1"] as const;
type Edition = (typeof editions)[number];
const roles = ["station", "csms"] as const;
const peerOf = { station: "csms", csms: "station" } as const;
const at = "2026-01-01T00:00:00Z";
const schemaSets = { "1.6": schemas16, "2.0.1": schemas201, "2.1": schemas21 };
type Json = { readonly [key: string]: unknown };

const offerOf = (version: Edition, options: object = {}) =>
  untyped(defineOffer, {
    version,
    binding: "json",
    schemas: schemaSets[version],
    ...options,
  }) as Offer<Edition>;

const ruleOf = (
  action: string,
  direction: "incoming-request" | "incoming-response",
  path: string,
  to?: string,
  id = "r",
) => ({
  id,
  action,
  direction,
  reason: "test",
  ...(to === undefined
    ? { behavior: "remove-null-optional-property", path }
    : { behavior: "rename-property", path, to }),
});

const profileOf = (version: Edition, rules: readonly object[], id = "p") =>
  untyped(defineCompatibilityProfile, {
    id,
    appliesTo: { versions: [version] },
    rules,
  }) as CompatibilityProfile;

type Frame = { readonly from: Role; readonly text: string; readonly parsed: unknown };

/**
 * A station and a CSMS of one edition over a memory link, on virtual time and
 * seeded ids. `drop` keeps a frame from its peer, which can then be answered by
 * hand with `write`.
 */
function connection(
  version: Edition,
  options: {
    readonly offers?: Partial<Record<Role, Offer<Edition>>>;
    readonly middleware?: readonly Middleware[];
    readonly drop?: (frame: Frame) => boolean;
  } = {},
) {
  const time = createVirtualTime({ start: new Date(at) });
  const ports = (seed: number) => ({
    clock: time.clock,
    scheduler: time.scheduler,
    ids: createSeededIds(seed),
    ...(options.middleware && { middleware: options.middleware }),
  });
  const station = createStation({
    offers: [options.offers?.station ?? offerOf(version)],
    ...ports(1),
  });
  const csms = createCsms({ offers: [options.offers?.csms ?? offerOf(version)], ...ports(2) });
  const frames: Frame[] = [];
  const link = createMemoryLink({
    scheduler: time.scheduler,
    intercept: ({ from, raw }) => {
      let parsed: unknown;
      try {
        parsed = JSON.parse(raw);
      } catch {
        parsed = undefined;
      }
      const frame = { from, text: raw, parsed };
      frames.push(frame);
      return options.drop?.(frame) ? { kind: "drop" } : { kind: "deliver" };
    },
  });
  const sessions = unwrap(untyped(connectMemory, station, csms, { link }) as never) as Record<
    Role,
    never
  >;
  const events: { readonly role: Role; readonly event: SessionEvent }[] = [];
  for (const role of roles) {
    for (const type of eventTypes) {
      untyped(onEvent, sessions[role], type, (event: SessionEvent) => {
        events.push({ role, event });
      });
    }
  }
  return {
    ...sessions,
    frames,
    events,
    /** Settles what the link and the sessions have to do now. */
    settle: () => time.advance(0),
    /** Writes a text as `from`, past its session. */
    async write(from: Role, frame: unknown) {
      await link[from].write(typeof frame === "string" ? frame : JSON.stringify(frame));
      await time.advance(0);
    },
    /** What the session of `role` was told, by type. */
    told: (role: Role) => events.filter((entry) => entry.role === role).map(({ event }) => event),
    writtenBy: (role: Role) =>
      frames.filter((frame) => frame.from === role).map(({ parsed }) => parsed),
  };
}

/** A CALL of each role, its response, and the property a deviation changes in each. */
const exchanges = (version: Edition) => {
  const legacy = version === "1.6";
  return {
    station: {
      action: "BootNotification",
      request: legacy
        ? { chargePointVendor: "Example", chargePointModel: "A" }
        : { reason: "PowerUp", chargingStation: { model: "A", vendorName: "Example" } },
      requestKey: legacy ? "chargePointModel" : "reason",
      response: { status: "Accepted", currentTime: at, interval: 60 },
      responseKey: "interval",
    },
    csms: {
      action: "Reset",
      request: { type: legacy ? "Soft" : "Immediate" },
      requestKey: "type",
      response: { status: "Accepted" },
      responseKey: "status",
    },
  };
};

const capitalized = (key: string) => `${key[0]?.toUpperCase()}${key.slice(1)}`;

/** The deviations that the rule kinds stand for: a null, and a property in another case. */
const deviations = [
  ["a null value", (payload: Json, key: string) => ({ ...payload, [key]: null })],
  [
    "a property in another case",
    (payload: Json, key: string) => {
      const { [key]: value, ...rest } = payload;
      return { ...rest, [capitalized(key)]: value };
    },
  ],
] as const;

const stream = { id: 1, pending: 0, basetime: at, data: [{ t: 0, v: "10" }] };

describe("Strict by default", () => {
  const cases = editions.flatMap((version) =>
    roles.flatMap((caller) =>
      deviations.map(([label, deviate]) => {
        const exchange = exchanges(version)[caller];
        return {
          version,
          caller,
          label,
          exchange,
          request: deviate(exchange.request, exchange.requestKey),
          response: deviate(exchange.response, exchange.responseKey),
        };
      }),
    ),
  );

  // The controls of the sweeps below: the same exchanges, undeviated, go through
  // every path that the sweeps see refuse, so that a validator refusing
  // everything would not pass them.
  const controls = editions.flatMap((version) =>
    roles.map((caller) => ({ version, caller, exchange: exchanges(version)[caller] })),
  );

  it.each(controls)(
    "lets a valid $caller CALL of $version through, sent by call or submit",
    async ({ version, caller, exchange }) => {
      const x = connection(version);
      const handled: unknown[] = [];
      untyped(onCall, x[peerOf[caller]], exchange.action, (payload: unknown) => {
        handled.push(payload);
        return exchange.response;
      });
      const called = untyped(call, x[caller], exchange.action, exchange.request);
      await x.settle();
      const submitted = (
        untyped(submit, x[caller], exchange.action, exchange.request) as {
          outcome: Promise<unknown>;
        }
      ).outcome;
      await x.settle();
      for (const outcome of [await called, await submitted]) {
        expect(outcome).toEqual({ ok: true, value: exchange.response });
      }
      expect(handled).toEqual([exchange.request, exchange.request]);
    },
  );

  it.each(controls)(
    "hands a valid $caller CALL of $version that it receives to its handler",
    async ({ version, caller, exchange }) => {
      const x = connection(version);
      const receiver = peerOf[caller];
      const handled: unknown[] = [];
      untyped(onCall, x[receiver], exchange.action, (payload: unknown) => {
        handled.push(payload);
        return exchange.response;
      });
      await x.write(caller, [2, "inbound-1", exchange.action, exchange.request]);
      expect(handled).toEqual([exchange.request]);
      expect(x.writtenBy(receiver)).toEqual([[3, "inbound-1", exchange.response]]);
      expect(x.told(receiver).map(({ type }) => type)).not.toContain("invalid-payload");
    },
  );

  it.each(controls)(
    "accepts the valid response to a $caller CALL of $version that it receives",
    async ({ version, caller, exchange }) => {
      const x = connection(version, {
        drop: ({ from, parsed }) => from === caller && (parsed as unknown[])[0] === 2,
      });
      const operation = untyped(submit, x[caller], exchange.action, exchange.request) as {
        messageId: string;
        outcome: Promise<unknown>;
      };
      await x.settle();
      await x.write(peerOf[caller], [3, operation.messageId, exchange.response]);
      await expect(operation.outcome).resolves.toEqual({ ok: true, value: exchange.response });
    },
  );

  it.each(
    controls.flatMap((entry) =>
      (["handler", "middleware"] as const).map((by) => ({ ...entry, by })),
    ),
  )(
    "sends the valid response that a $by gives to a $caller CALL of $version",
    async ({ version, caller, exchange, by }) => {
      const middleware: Middleware[] =
        by === "middleware" ? [async () => ({ kind: "response", payload: exchange.response })] : [];
      const x = connection(version, { middleware });
      const receiver = peerOf[caller];
      untyped(onCall, x[receiver], exchange.action, () => exchange.response);
      const outcome = untyped(call, x[caller], exchange.action, exchange.request);
      await x.settle();
      await expect(outcome).resolves.toEqual({ ok: true, value: exchange.response });
      expect(x.told(receiver).map(({ type }) => type)).not.toContain("handler-error");
    },
  );

  it.each(cases)(
    "refuses $label in a $caller CALL of $version, sent by call or submit",
    async ({ version, caller, exchange, request }) => {
      const x = connection(version);
      const called = await untyped(call, x[caller], exchange.action, request);
      const submitted = await (
        untyped(submit, x[caller], exchange.action, request) as { outcome: Promise<unknown> }
      ).outcome;
      for (const outcome of [called, submitted]) {
        expect(outcome).toMatchObject({ ok: false, error: { kind: "invalid-payload" } });
      }
      expect(x.frames).toEqual([]);
    },
  );

  it.each(cases)(
    "refuses $label in a $caller CALL of $version that it receives, before its handler",
    async ({ version, caller, exchange, request }) => {
      const x = connection(version);
      const receiver = peerOf[caller];
      const handled: unknown[] = [];
      untyped(onCall, x[receiver], exchange.action, (payload: unknown) => {
        handled.push(payload);
        return exchange.response;
      });
      await x.write(caller, [2, "inbound-1", exchange.action, request]);
      expect(handled).toEqual([]);
      expect(x.writtenBy(receiver)).toEqual([[4, "inbound-1", expect.any(String), "", {}]]);
      expect(x.told(receiver).map(({ type }) => type)).toContain("invalid-payload");
    },
  );

  it.each(cases)(
    "refuses $label in the response to a $caller CALL of $version that it receives",
    async ({ version, caller, exchange, response }) => {
      const x = connection(version, {
        drop: ({ from, parsed }) => from === caller && (parsed as unknown[])[0] === 2,
      });
      const operation = untyped(submit, x[caller], exchange.action, exchange.request) as {
        messageId: string;
        outcome: Promise<unknown>;
      };
      await x.settle();
      await x.write(peerOf[caller], [3, operation.messageId, response]);
      await expect(operation.outcome).resolves.toMatchObject({
        ok: false,
        error: { kind: "invalid-response" },
      });
    },
  );

  it.each(
    cases.flatMap((entry) => (["handler", "middleware"] as const).map((by) => ({ ...entry, by }))),
  )(
    "refuses $label in the response that a $by gives to a $caller CALL of $version",
    async ({ version, caller, exchange, response, by }) => {
      const middleware: Middleware[] =
        by === "middleware" ? [async () => ({ kind: "response", payload: response })] : [];
      const x = connection(version, { middleware });
      const receiver = peerOf[caller];
      untyped(onCall, x[receiver], exchange.action, () =>
        by === "handler" ? response : exchange.response,
      );
      const outcome = untyped(call, x[caller], exchange.action, exchange.request);
      await x.settle();
      await expect(outcome).resolves.toMatchObject({ ok: false, error: { kind: "remote" } });
      expect(x.told(receiver)).toContainEqual(
        expect.objectContaining({
          type: "handler-error",
          reason: by === "handler" ? "response" : "middleware",
        }),
      );
    },
  );

  const sendCases = [
    { label: "nothing", payload: stream },
    ...deviations.map(([label, deviate]) => ({ label, payload: deviate(stream, "pending") })),
  ];

  it.each(sendCases)(
    "refuses $label in a 2.1 SEND of the station, sent or received, and takes it valid",
    async ({ label, payload }) => {
      const valid = label === "nothing";
      const x = connection("2.1");
      const received: unknown[] = [];
      untyped(onSend, x.csms, "NotifyPeriodicEventStream", (value: unknown) => {
        received.push(value);
      });
      const sent = untyped(send, x.station, "NotifyPeriodicEventStream", payload);
      await x.settle();
      await expect(sent).resolves.toMatchObject(
        valid ? { ok: true } : { ok: false, error: { kind: "invalid-payload" } },
      );
      expect(x.writtenBy("station")).toEqual(
        valid ? [[6, expect.any(String), "NotifyPeriodicEventStream", payload]] : [],
      );
      await x.write("station", [6, "send-1", "NotifyPeriodicEventStream", payload]);
      expect(received).toEqual(valid ? [payload, payload] : []);
      const refusal = expect.objectContaining({
        type: "invalid-payload",
        messageType: 6,
        messageId: "send-1",
      });
      if (valid) expect(x.told("csms")).not.toContainEqual(refusal);
      else expect(x.told("csms")).toContainEqual(refusal);
    },
  );

  // The 2.1 action map routes NotifyPeriodicEventStream, the only SEND, from the
  // station to the CSMS alone (src/model/generated/actions.ts, its `SEND`
  // routes): `send` types its session as a station's, and a CSMS sends no SEND,
  // valid or not, nor does a station take one.
  it.each(sendCases)(
    "sends no 2.1 SEND of the CSMS, and takes none at the station, with $label in it",
    async ({ payload }) => {
      const x = connection("2.1");
      await expect(
        untyped(send, x.csms, "NotifyPeriodicEventStream", payload),
      ).resolves.toMatchObject({ ok: false, error: { kind: "unsupported-action" } });
      expect(x.frames).toEqual([]);
      expect(() => untyped(onSend, x.station, "NotifyPeriodicEventStream", () => {})).toThrow(
        new TypeError("Action cannot be received on this session"),
      );
      await x.write("csms", [6, "send-1", "NotifyPeriodicEventStream", payload]);
      expect(x.writtenBy("station")).toEqual([]);
      expect(x.told("station").map(({ type }) => type)).not.toContain("invalid-payload");
    },
  );
});

/** The signed data of each edition, written out here so that the inventory cannot shrink the sweep. */
const signedData: Readonly<Record<Edition, readonly (readonly [string, string])[]>> = {
  "1.6": [
    ["SignedUpdateFirmware", "/firmware/signature"],
    ["SignedUpdateFirmware", "/firmware/signingCertificate"],
    ["MeterValues", "/meterValue/*/sampledValue/*/value"],
    ["MeterValues", "/meterValue/*/sampledValue/*/format"],
    ["StopTransaction", "/transactionData/*/sampledValue/*/value"],
    ["StopTransaction", "/transactionData/*/sampledValue/*/format"],
  ],
  "2.0.1": [
    ["UpdateFirmware", "/firmware/signature"],
    ["UpdateFirmware", "/firmware/signingCertificate"],
    ["MeterValues", "/meterValue/*/sampledValue/*/signedMeterValue"],
    ["TransactionEvent", "/meterValue/*/sampledValue/*/signedMeterValue"],
  ],
  "2.1": [
    ["UpdateFirmware", "/firmware/signature"],
    ["UpdateFirmware", "/firmware/signingCertificate"],
    ["MeterValues", "/meterValue/*/sampledValue/*/signedMeterValue"],
    ["TransactionEvent", "/meterValue/*/sampledValue/*/signedMeterValue"],
    ["NotifyChargingLimit", "/chargingSchedule/*/signatureId"],
    ["NotifyEVChargingSchedule", "/chargingSchedule/signatureId"],
    ["ReportChargingProfiles", "/chargingProfile/*/chargingSchedule/*/signatureId"],
    ["ReportChargingProfiles", "/chargingProfile/*/priceScheduleSignature"],
    ["RequestStartTransaction", "/chargingProfile/chargingSchedule/*/signatureId"],
    ["RequestStartTransaction", "/chargingProfile/priceScheduleSignature"],
    ["SetChargingProfile", "/chargingProfile/chargingSchedule/*/signatureId"],
    ["SetChargingProfile", "/chargingProfile/priceScheduleSignature"],
  ],
};

const lastName = (path: string) => path.slice(path.lastIndexOf("/") + 1);
const parentOf = (path: string) => path.slice(0, path.lastIndexOf("/"));
/** The properties above a path, past its lists, closest first. */
const ancestorsOf = (path: string): string[] => {
  const parent = parentOf(path).replace(/(?:\/\*)+$/, "");
  return parent === "" ? [] : [parent, ...ancestorsOf(parent)];
};

/** The rules that change `path`: on it, out of it and onto it. */
const onPath = (action: string, path: string) => [
  ruleOf(action, "incoming-request", path),
  ruleOf(action, "incoming-request", path, "other"),
  ruleOf(action, "incoming-request", `${parentOf(path)}/Other`, lastName(path)),
];

const attemptsOn = (action: string, path: string) =>
  [
    ["at", onPath(action, path)],
    ["above", ancestorsOf(path).flatMap((ancestor) => onPath(action, ancestor))],
    [
      "below",
      [
        ruleOf(action, "incoming-request", `${path}/x`),
        ruleOf(action, "incoming-request", `${path}/x`, "y"),
        ruleOf(action, "incoming-request", `${path}/*/x`, "y"),
      ],
    ],
  ] as const;

const refusal = new TypeError(
  'Compatibility rule "r" must not change signed data or what holds it',
);

describe("Integrity by design", () => {
  const entries = editions.flatMap((version) =>
    signedData[version].flatMap(([action, path]) =>
      attemptsOn(action, path).map(([position, rules]) => ({
        version,
        action,
        path,
        position,
        rules,
      })),
    ),
  );

  it("sweeps signature and signingCertificate in each edition, and every position", () => {
    for (const version of editions) {
      const paths = signedData[version].map(([, path]) => path);
      expect(paths).toEqual(
        expect.arrayContaining(["/firmware/signature", "/firmware/signingCertificate"]),
      );
    }
    expect(
      entries.filter(({ position, rules }) => position === "above" && rules.length === 0),
    ).toEqual([]);
  });

  it.each(entries)(
    "refuses at definition every rule $position $path of $action in $version",
    ({ version, rules }) => {
      for (const rule of rules) {
        for (const direction of ["incoming-request", "incoming-response"]) {
          expect(() => profileOf(version, [{ ...rule, direction }])).toThrow(refusal);
        }
      }
    },
  );

  it.each(
    editions.flatMap((version) =>
      signedData[version].map(([action, path]) => ({ version, action, path })),
    ),
  )("takes a rule beside $path of $action in $version", ({ version, action, path }) => {
    const beside = ruleOf(action, "incoming-request", `${parentOf(path)}/Other`, "another");
    expect(profileOf(version, [beside]).rules).toHaveLength(1);
  });

  it("knows no rule kind beyond those swept, and none of them reaches a payload without a path", () => {
    expect(() =>
      profileOf("2.1", [{ ...ruleOf("Heartbeat", "incoming-request", "/a"), behavior: "x" }]),
    ).toThrow(
      new TypeError(
        'Compatibility rule "r" behavior must be one of remove-null-optional-property, rename-property, accept-long-error-description',
      ),
    );
    const long = {
      id: "r",
      action: "Heartbeat",
      direction: "incoming-response",
      reason: "test",
      behavior: "accept-long-error-description",
    };
    expect(profileOf("2.1", [long]).rules).toHaveLength(1);
    expect(() => profileOf("2.1", [{ ...long, path: "/firmware/signature" }])).toThrow(TypeError);
  });

  const signature = "MEUCIQ+/= é\n  ";
  const certificate = "-----BEGIN CERTIFICATE-----\nMIIB/+==\n-----END CERTIFICATE-----\n";
  const firmware = {
    location: "https://example.com/fw",
    retrieveDateTime: at,
    signingCertificate: certificate,
    signature,
  };
  const signedMeterValue = {
    signedMeterData: "PFNpZ25lZD4= +/",
    signingMethod: "ECDSA-secp256r1-SHA256",
    encodingMethod: "OCMF",
    publicKey: "MFkwEwYHKoZIzj0CAQ==",
  };
  const signedSamples = [
    { timestamp: at, sampledValue: [{ value: signature, format: "SignedData" }] },
  ];
  const legacySampled = (list: string) =>
    ["value", "format"].map((name) => `/${list}/0/sampledValue/0/${name}`);
  const meterValue = [{ timestamp: at, sampledValue: [{ value: 1.5, signedMeterValue }] }];
  const signedMeter = Object.keys(signedMeterValue).map(
    (name) => `/meterValue/0/sampledValue/0/signedMeterValue/${name}`,
  );
  const schedule = {
    id: 1,
    chargingRateUnit: "W",
    chargingSchedulePeriod: [{ startPeriod: 0, limit: 11000 }],
    // An integer, by the 2.1 schema of ChargingScheduleType.
    signatureId: 7,
  };
  const profile = {
    id: 1,
    stackLevel: 0,
    chargingProfilePurpose: "TxProfile",
    chargingProfileKind: "Relative",
    chargingSchedule: [schedule],
    priceScheduleSignature: signature,
  };
  type Crossing = {
    readonly version: Edition;
    readonly receiver: Role;
    readonly action: string;
    readonly nullPath: string;
    readonly payload: Json;
    readonly response: Json;
    readonly signed: readonly string[];
    readonly subtree: string;
  };
  const crossings = editions.flatMap((version): Crossing[] => {
    const legacy = version === "1.6";
    const common: Crossing[] = [
      {
        version,
        receiver: "station",
        action: legacy ? "SignedUpdateFirmware" : "UpdateFirmware",
        nullPath: "/retries",
        payload: { requestId: 1, firmware, retries: null },
        response: { status: "Accepted" },
        signed: ["/firmware/signature", "/firmware/signingCertificate"],
        subtree: "firmware",
      },
      legacy
        ? {
            version,
            receiver: "csms",
            action: "MeterValues",
            nullPath: "/transactionId",
            payload: { connectorId: 1, transactionId: null, meterValue: signedSamples },
            response: {},
            signed: legacySampled("meterValue"),
            subtree: "meterValue",
          }
        : {
            version,
            receiver: "csms",
            action: "MeterValues",
            nullPath: "/customData",
            payload: { evseId: 1, customData: null, meterValue },
            response: {},
            signed: signedMeter,
            subtree: "meterValue",
          },
      legacy
        ? {
            version,
            receiver: "csms",
            action: "StopTransaction",
            nullPath: "/reason",
            payload: {
              transactionId: 1,
              timestamp: at,
              meterStop: 10,
              reason: null,
              transactionData: signedSamples,
            },
            response: {},
            signed: legacySampled("transactionData"),
            subtree: "transactionData",
          }
        : {
            version,
            receiver: "csms",
            action: "TransactionEvent",
            nullPath: "/customData",
            payload: {
              eventType: "Updated",
              timestamp: at,
              triggerReason: "MeterValuePeriodic",
              seqNo: 1,
              transactionInfo: { transactionId: "t-1" },
              customData: null,
              meterValue,
            },
            response: {},
            signed: signedMeter,
            subtree: "meterValue",
          },
    ];
    if (version !== "2.1") return common;
    const charging = (
      receiver: Role,
      action: string,
      payload: Json,
      response: Json,
      signed: readonly string[],
      subtree: string,
    ): Crossing => ({
      version,
      receiver,
      action,
      nullPath: "/customData",
      payload: { ...payload, customData: null },
      response,
      signed,
      subtree,
    });
    const profileSigned = (prefix: string) => [
      `${prefix}/chargingSchedule/0/signatureId`,
      `${prefix}/priceScheduleSignature`,
    ];
    return [
      ...common,
      charging(
        "csms",
        "NotifyChargingLimit",
        { chargingLimit: { chargingLimitSource: "EMS" }, chargingSchedule: [schedule] },
        {},
        ["/chargingSchedule/0/signatureId"],
        "chargingSchedule",
      ),
      charging(
        "csms",
        "NotifyEVChargingSchedule",
        { timeBase: at, evseId: 1, chargingSchedule: schedule },
        { status: "Accepted" },
        ["/chargingSchedule/signatureId"],
        "chargingSchedule",
      ),
      charging(
        "csms",
        "ReportChargingProfiles",
        { requestId: 1, chargingLimitSource: "CSO", evseId: 1, chargingProfile: [profile] },
        {},
        profileSigned("/chargingProfile/0"),
        "chargingProfile",
      ),
      charging(
        "station",
        "RequestStartTransaction",
        {
          remoteStartId: 1,
          idToken: { idToken: "A", type: "ISO14443" },
          chargingProfile: profile,
        },
        { status: "Accepted" },
        profileSigned("/chargingProfile"),
        "chargingProfile",
      ),
      charging(
        "station",
        "SetChargingProfile",
        { evseId: 1, chargingProfile: profile },
        { status: "Accepted" },
        profileSigned("/chargingProfile"),
        "chargingProfile",
      ),
    ];
  });
  const read = (value: unknown, pointer: string) =>
    pointer
      .split("/")
      .slice(1)
      .reduce<unknown>((node, key) => (node as Json | undefined)?.[key], value);
  /** Whether a pointer of a crossing is on or into a path of the inventory. */
  const reaches = (pointer: string, path: string) =>
    new RegExp(`^${path.replaceAll("*", "\\d+")}(?:/|$)`).test(pointer);

  it("crosses every path of the inventory, and the inventory holds every protected path", () => {
    for (const version of editions) {
      const inventory = [
        ...Object.entries(PROTECTED_PATHS[version]).flatMap(([action, paths]) =>
          paths.map((path) => [action, path] as const),
        ),
        ...Object.entries(SAMPLED_VALUES[version]).flatMap(([action, list]) =>
          ["value", "format"].map((name) => [action, `${list}/${name}`] as const),
        ),
      ];
      expect(inventory.length).toBeGreaterThan(0);
      expect(signedData[version]).toEqual(expect.arrayContaining(inventory));
      const uncrossed = signedData[version].filter(
        ([action, path]) =>
          !crossings.some(
            (crossing) =>
              crossing.version === version &&
              crossing.action === action &&
              crossing.signed.some((pointer) => reaches(pointer, path)),
          ),
      );
      expect(uncrossed).toEqual([]);
    }
  });

  it.each(crossings)(
    "lets the signed data of a $action that a $version $receiver receives cross apply unchanged",
    async ({ version, receiver, action, nullPath, payload, response, signed, subtree }) => {
      const compatibility = {
        mode: "apply",
        profiles: [profileOf(version, [ruleOf(action, "incoming-request", nullPath)])],
      };
      const x = connection(version, {
        offers: { [receiver]: offerOf(version, { compatibility }) },
      });
      const handled: Json[] = [];
      untyped(onCall, x[receiver], action, (value: Json) => {
        handled.push(value);
        return response;
      });
      await x.write(peerOf[receiver], [2, "signed-1", action, payload]);
      expect(x.writtenBy(receiver)).toEqual([[3, "signed-1", response]]);
      // The rules ran and changed the message, past what was signed.
      expect(x.told(receiver)).toContainEqual(
        expect.objectContaining({
          type: "compatibility",
          verdict: "accepted",
          rules: [expect.objectContaining({ status: "applied" })],
        }),
      );
      expect(handled).toHaveLength(1);
      expect(handled[0]).not.toHaveProperty(nullPath.slice(1));
      for (const pointer of signed) {
        // A value there, so that two absent ones cannot pass for one kept.
        const sent = read(payload, pointer);
        if (typeof sent === "number") expect(Number.isInteger(sent)).toBe(true);
        else expect(sent).toMatch(/^[\s\S]+$/);
        expect(read(handled[0], pointer)).toBe(sent);
      }
      expect(handled[0]?.[subtree]).toStrictEqual(payload[subtree]);
    },
  );

  describe.each(["2.0.1", "2.1"] as const)(
    "a rename of a container that the inventory does not know, in %s",
    (version) => {
      /** A BootNotification whose station is misspelled `chargePoint`, with `customData`. */
      async function receive(customData: Json) {
        const rule = ruleOf(
          "BootNotification",
          "incoming-request",
          "/chargePoint",
          "chargingStation",
        );
        const compatibility = { mode: "apply", profiles: [profileOf(version, [rule])] };
        const x = connection(version, { offers: { csms: offerOf(version, { compatibility }) } });
        const handled: Json[] = [];
        untyped(onCall, x.csms, "BootNotification", (value: Json) => {
          handled.push(value);
          return { status: "Accepted", currentTime: at, interval: 60 };
        });
        const chargePoint = { model: "A", vendorName: "Example", customData };
        await x.write("station", [
          2,
          "moved-1",
          "BootNotification",
          { reason: "PowerUp", chargePoint },
        ]);
        const [event] = x.told("csms").filter(({ type }) => type === "compatibility");
        return { handled, event, answers: x.writtenBy("csms") };
      }

      it("refuses it when the customData it would move holds signed-looking data", async () => {
        const { handled, event, answers } = await receive({
          vendorId: "com.example",
          vendor: { signedBlob: signature },
        });
        expect(handled).toEqual([]);
        expect(answers).toEqual([[ERROR, "moved-1", expect.any(String), expect.any(String), {}]]);
        expect(event).toMatchObject({
          verdict: "refused",
          rules: [{ status: "rejected", reason: "signed-data" }],
        });
      });

      it("applies it to a customData without such data", async () => {
        const customData = { vendorId: "com.example", vendor: { blob: signature } };
        const { handled, event } = await receive(customData);
        expect(event).toMatchObject({ verdict: "accepted", rules: [{ status: "applied" }] });
        expect(handled).toEqual([
          {
            reason: "PowerUp",
            chargingStation: { model: "A", vendorName: "Example", customData },
          },
        ]);
      });
    },
  );
});

const RESULT = 3;
const ERROR = 4;
const kinds = ["offer", "strict", "audit", "apply"] as const;
type Kind = (typeof kinds)[number];

/** What the override of each kind replaces the policy of the offer with, for connection `index`. */
const overrideOf = (kind: Kind, own: CompatibilityProfile): CompatibilityOptions | undefined =>
  kind === "offer"
    ? undefined
    : kind === "strict"
      ? { profiles: [own] }
      : { mode: kind, profiles: [own] };

describe("Compatibility per peer", () => {
  it.each(editions)(
    "keeps the policy of each of N connections of %s to its own, on one endpoint",
    async (version) => {
      const { action, request, requestKey, response } = exchanges(version).station;
      /** A request that only the rename from `key${suffix}` makes valid. */
      const misspelled = (suffix: string) => {
        const { [requestKey]: value, ...rest } = request as Json;
        return { ...rest, [`${requestKey}${suffix}`]: value };
      };
      const renaming = (suffix: string, id: string) =>
        profileOf(
          version,
          [ruleOf(action, "incoming-request", `/${requestKey}${suffix}`, requestKey, "rename")],
          id,
        );
      const offered = offerOf(version, {
        compatibility: { mode: "apply", profiles: [renaming("Offer", "offer")] },
      });
      const drawn = fc
        .array(fc.constantFrom(...kinds), { minLength: 2, maxLength: 5 })
        .chain((policies) => {
          const messages = policies.flatMap((_, index) =>
            [...policies.map((__, other) => String(other)), "Offer"].map((suffix) => ({
              index,
              suffix,
            })),
          );
          return fc.tuple(
            fc.constant(policies),
            fc.shuffledSubarray(messages, {
              minLength: messages.length,
              maxLength: messages.length,
            }),
          );
        });
      await assertAsyncProperty(
        fc.asyncProperty(drawn, async ([policies, order]) => {
          const time = createVirtualTime({ start: new Date(at) });
          const ports = (seed: number) => ({
            clock: time.clock,
            scheduler: time.scheduler,
            ids: createSeededIds(seed),
          });
          const station = createStation({ offers: [offerOf(version)], ...ports(1) });
          const csms = createCsms({ offers: [offered], ...ports(2) });
          const seen = policies.map(() => new Map<string, { answer?: number; event?: object }>());
          const writers = policies.map((kind, index) => {
            const link = createMemoryLink({
              scheduler: time.scheduler,
              intercept: ({ from, raw }) => {
                if (from === "csms") {
                  const [type, id] = JSON.parse(raw) as [number, string];
                  if (seen[index]?.has(id)) seen[index].get(id)!.answer = type;
                }
                return { kind: "deliver" };
              },
            });
            const override = overrideOf(kind, renaming(String(index), `connection-${index}`));
            const sessions = unwrap(
              untyped(connectMemory, station, csms, {
                identity: `peer-${index}`,
                link,
                ...(override && { compatibility: { csms: override } }),
              }) as never,
            ) as Record<Role, never>;
            untyped(onCall, sessions.csms, action, () => response);
            untyped(
              onEvent,
              sessions.csms,
              "compatibility",
              (event: SessionEvent & { type: "compatibility" }) => {
                seen[index]!.get(event.messageId)!.event = {
                  verdict: event.verdict,
                  profiles: event.rules.map((rule) => rule.profile),
                };
              },
            );
            return link.station;
          });
          for (const { index, suffix } of order) {
            const id = `${index}-${suffix}`;
            seen[index]!.set(id, {});
            await writers[index]!.write(JSON.stringify([2, id, action, misspelled(suffix)]));
            await time.advance(0);
          }
          policies.forEach((kind, index) => {
            const own = kind === "offer" ? "Offer" : String(index);
            const profile = kind === "offer" ? "offer" : `connection-${index}`;
            const expected = [...seen[index]!.keys()].sort().map((id) => {
              const suffix = id.slice(id.indexOf("-") + 1);
              const valid = suffix === own;
              return [
                id,
                {
                  answer: valid && (kind === "apply" || kind === "offer") ? RESULT : ERROR,
                  ...(kind !== "strict" && {
                    event: { verdict: valid ? "accepted" : "refused", profiles: [profile] },
                  }),
                },
              ];
            });
            expect([...seen[index]!.entries()].sort(([a], [b]) => (a < b ? -1 : 1))).toEqual(
              expected,
            );
          });
        }),
        25,
      );
    },
    PROPERTY_TEST_TIMEOUT,
  );
});

// Never in a property name, an action, a message id or an error code: those are
// in the events by design.
const canary = "canary-4f1c";

/** Every event and wire observation of a run in which the peer sends the canary everywhere it may. */
async function privacyRun(version: Edition, capture?: (content: CapturedContent) => void) {
  const { action, request, requestKey, response } = exchanges(version).station;
  const legacy = version === "1.6";
  const nullPath = legacy ? "/iccid" : "/chargingStation/serialNumber";
  const compatibility = {
    mode: "audit",
    profiles: [profileOf(version, [ruleOf(action, "incoming-request", nullPath)])],
  };
  let dropping = false;
  const x = connection(version, {
    offers: { csms: offerOf(version, { compatibility, ...(capture && { capture }) }) },
    drop: ({ from, parsed }) => dropping && from === "csms" && (parsed as unknown[])[0] === 2,
  });
  const valued = {
    ...request,
    [requestKey]: legacy ? canary : request[requestKey as keyof typeof request],
  } as Json;
  const withNull = legacy
    ? { ...valued, iccid: null }
    : { ...valued, chargingStation: { model: canary, vendorName: canary, serialNumber: null } };
  const tooLong = legacy
    ? { ...valued, chargePointModel: canary.repeat(3) }
    : { ...valued, chargingStation: { model: canary.repeat(3), vendorName: "Example" } };
  untyped(onCall, x.csms, action, () => response);
  untyped(onCall, x.csms, "DataTransfer", (_: unknown, context: HandlerContext) => {
    if (context.messageId === "throws") throw new Error(canary);
    if (context.messageId === "errs") return callError("GenericError", canary, { note: canary });
    return { status: canary };
  });
  const dataTransfer = { vendorId: "Example", data: canary };
  await x.write("station", [2, "boot", action, valued]);
  await x.write("station", [2, "null", action, withNull]);
  await x.write("station", [2, "long", action, tooLong]);
  for (const id of ["throws", "errs", "invalid"]) {
    await x.write("station", [2, id, "DataTransfer", dataTransfer]);
  }
  await x.write("station", [3, "late", { status: "Accepted", data: canary }]);
  await x.write("station", [4, "late-error", "GenericError", canary, { note: canary }]);
  await x.write("station", `[2,"refused","DataTransfer",{"vendorId":"${canary}"},1]`);
  // The CSMS calls in turn, one CALL in flight, and the peer answers by hand.
  dropping = true;
  const answered = async (reply: (id: unknown) => unknown[]) => {
    const outcome = untyped(call, x.csms, "DataTransfer", { vendorId: "Example" });
    await x.settle();
    const id = (
      x.writtenBy("csms").findLast((frame) => (frame as unknown[])[0] === 2) as unknown[]
    )[1];
    await x.write("station", reply(id));
    return outcome;
  };
  const replied = await answered((id) => [3, id, { status: canary }]);
  const remote = await answered((id) => [4, id, "GenericError", canary, { note: canary }]);
  if (version === "2.1") {
    await x.write("station", [5, "boot", "GenericError", canary, { note: canary }]);
    await x.write("station", [
      6,
      "stream",
      "NotifyPeriodicEventStream",
      { ...stream, pending: canary },
    ]);
  }
  const observations: unknown[] = [];
  const inspector = createWireInspector({
    onObservation: (observation) => void observations.push(observation),
    now: () => new Date(at),
  });
  for (const { from, text } of x.frames) {
    inspector.observe(text, {
      direction: from === "station" ? "station-to-csms" : "csms-to-station",
      version,
    });
  }
  return { x, observations, outcomes: [await replied, await remote] };
}

describe("Privacy by default", () => {
  it.each(editions)(
    "keeps what the peer sends out of every event of %s while nothing captures it",
    async (version) => {
      const { x, observations, outcomes } = await privacyRun(version);
      // The canary did travel, and reached the application where it belongs.
      expect(x.frames.filter(({ text }) => text.includes(canary)).length).toBeGreaterThan(10);
      expect(outcomes[1]).toMatchObject({ error: { kind: "remote", description: canary } });
      const types = new Set(x.events.map(({ event }) => event.type));
      expect([...types].sort()).toEqual(
        expect.arrayContaining([
          "compatibility",
          "frame",
          "handler-error",
          "invalid-payload",
          "invalid-response",
          "late-response",
          "refused-frame",
          ...(version === "2.1" ? ["call-result-error"] : []),
        ]),
      );
      expect(observations).toHaveLength(x.frames.length);
      const leaks = [...x.events.map(({ event }) => event), ...observations]
        .map((value) => JSON.stringify(value))
        .filter((text) => text.includes(canary));
      expect(leaks).toEqual([]);
    },
  );

  it.each(editions)(
    "keeps the payloads out of the events of apply mode and of refused calls of %s",
    async (version) => {
      const { action, request, response } = exchanges(version).station;
      const legacy = version === "1.6";
      // The rename moves a value of the peer, which then reaches the handler.
      const renamed = (model: string) =>
        legacy
          ? { chargePointVendor: canary, chargePointModelX: model }
          : { reason: "PowerUp", chargingStation: { vendorName: canary, modelX: model } };
      const compatibility = {
        mode: "apply",
        profiles: [
          profileOf(version, [
            ruleOf(action, "incoming-request", legacy ? "/iccid" : "/customData", undefined, "n"),
            ruleOf(
              action,
              "incoming-request",
              legacy ? "/chargePointModelX" : "/chargingStation/modelX",
              legacy ? "chargePointModel" : "model",
            ),
          ]),
        ],
      };
      const x = connection(version, { offers: { csms: offerOf(version, { compatibility }) } });
      const handled: unknown[] = [];
      untyped(onCall, x.csms, action, (value: unknown) => {
        handled.push(value);
        return response;
      });
      await x.write("station", [2, "renamed", action, renamed(canary)]);
      // Too long once renamed: refused, with the failure of strict validation.
      await x.write("station", [2, "too-long", action, renamed(canary.repeat(3))]);
      const withNull = legacy
        ? { ...request, chargePointVendor: canary, iccid: null }
        : {
            reason: "PowerUp",
            chargingStation: { model: "A", vendorName: canary },
            customData: null,
          };
      await x.write("station", [2, "null", action, withNull]);
      expect(handled).toHaveLength(2);
      expect(JSON.stringify(handled[0])).toContain(canary);
      const told = x.events.map(({ event }) => event);
      const compatibilities = told.filter(({ type }) => type === "compatibility");
      expect(compatibilities).toEqual([
        expect.objectContaining({ mode: "apply", verdict: "accepted", failure: expect.anything() }),
        expect.objectContaining({ mode: "apply", verdict: "refused", failure: expect.anything() }),
        expect.objectContaining({ mode: "apply", verdict: "accepted", failure: expect.anything() }),
      ]);
      // `r` is the rename, `n` the removal of a null.
      expect(compatibilities[0]).toMatchObject({
        rules: expect.arrayContaining([expect.objectContaining({ rule: "r", status: "applied" })]),
      });
      expect(compatibilities[2]).toMatchObject({
        rules: expect.arrayContaining([expect.objectContaining({ rule: "n", status: "applied" })]),
      });
      // Refused before a frame is written, and so told of to nobody: the
      // failure goes to the caller alone.
      const refusals = [
        await untyped(call, x.csms, "DataTransfer", { vendorId: canary.repeat(30) }),
        await (
          untyped(submit, x.station, "DataTransfer", { vendorId: canary.repeat(30) }) as {
            outcome: Promise<unknown>;
          }
        ).outcome,
        ...(version === "2.1"
          ? [
              await untyped(send, x.station, "NotifyPeriodicEventStream", {
                ...stream,
                pending: canary,
              }),
            ]
          : []),
      ];
      for (const refusal of refusals) {
        expect(refusal).toMatchObject({
          ok: false,
          error: { kind: "invalid-payload", failure: { diagnostics: expect.anything() } },
        });
      }
      expect(x.events.map(({ event }) => event)).toEqual(told);
      const observations: unknown[] = [];
      const inspector = createWireInspector({
        onObservation: (observation) => void observations.push(observation),
        now: () => new Date(at),
      });
      for (const { from, text } of x.frames) {
        inspector.observe(text, {
          direction: from === "station" ? "station-to-csms" : "csms-to-station",
          version,
        });
      }
      expect(observations).toHaveLength(x.frames.length);
      const leaks = [...told, ...observations]
        .map((value) => JSON.stringify(value))
        .filter((text) => text.includes(canary));
      expect(leaks).toEqual([]);
    },
  );

  it.each(editions)(
    "gives what the peer sends to the capture of an offer of %s",
    async (version) => {
      const captured: CapturedContent[] = [];
      await privacyRun(version, (content) => void captured.push(content));
      const types = captured.map(({ type }) => type);
      expect(types).toContain("compatibility");
      if (version === "2.1") expect(types).toContain("call-result-error");
      expect(captured.every((content) => JSON.stringify(content).includes(canary))).toBe(true);
    },
  );
});
