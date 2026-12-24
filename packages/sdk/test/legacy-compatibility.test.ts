// Compatibility profiles on OCPP 1.2 and 1.5 JSON sessions (#171), and the one
// exception to the integrity rules (#174): the rename of the list of
// SampledValues that the GIR OCPP-J 1.5 page spells `values`.
import { describe, expect, it } from "vite-plus/test";

import { defineCompatibilityProfile } from "../src/compatibility/index.js";
import type { CompatibilityMode } from "../src/compatibility/index.js";
import { defineOffer } from "../src/index.js";
import type { OfferInternals } from "../src/rpc/actions.js";
import { offerInternals } from "../src/rpc/endpoint.js";
import { schemas as schemas12 } from "../src/validation/v12.js";
import { schemas as schemas15 } from "../src/validation/v15.js";
import { open } from "./compatibility-peer.js";
import { untyped } from "./session-peer.js";

const at = "2026-01-01T00:00:00Z";
const schemas = { "1.2": schemas12, "1.5": schemas15 } as const;
const offerOf = (version: "1.2" | "1.5", mode: CompatibilityMode, rules: readonly object[]) =>
  offerInternals(
    untyped(defineOffer, {
      version,
      binding: "json",
      schemas: schemas[version],
      compatibility: {
        mode,
        profiles: [
          untyped(defineCompatibilityProfile, {
            id: "legacy",
            appliesTo: { versions: [version] },
            rules,
          }),
        ],
      },
    }) as never,
  ) as OfferInternals;
const rename = (id: string, action: string, path: string, to: string) => ({
  id,
  action,
  direction: "incoming-request",
  behavior: "rename-property",
  path,
  to,
  reason: "GIR OCPP-J 1.5 page",
});
const meterValues = rename("gir-meter-values", "MeterValues", "/values/*/values", "value");
const stopTransaction = rename(
  "gir-stop-transaction",
  "StopTransaction",
  "/transactionData/*/values/*/values",
  "value",
);

// A signed sample beside a raw one, members in an order of their own: the list
// must reach the handler as it came, the signed text untouched.
const signed = "AP;0;3;ALCV3ABBBISHMA2RYEGAZE3HV5YQBQRQAEHAR2MCAGBY6LGYOCVRYNZH2O";
const samples = [
  { format: "SignedData", value: signed, context: "Transaction.End", unit: "Wh" },
  { value: "1234", measurand: "Energy.Active.Import.Register" },
];
const girMeterValues = {
  connectorId: 1,
  transactionId: 7,
  values: [{ timestamp: at, values: samples }],
};
const girStop = {
  transactionId: 7,
  timestamp: at,
  meterStop: 1234,
  transactionData: [{ values: [{ timestamp: at, values: samples }] }],
};
/**
 * The list of samples a handler got, as text: it shows that the parsed content
 * of each sample, its key order included, is kept. It is no wire-byte equality.
 */
const textOf = (value: unknown) => JSON.stringify(value);

describe("a compatibility profile of OCPP 1.2 or 1.5", () => {
  it.each(["1.2", "1.5"] as const)("is taken by an offer of OCPP %s", (version) => {
    const nullIccid = {
      id: "null-iccid",
      action: "BootNotification",
      direction: "incoming-request",
      behavior: "remove-null-optional-property",
      path: "/iccid",
      reason: "test",
    };
    const boot = { chargePointVendor: "Example", chargePointModel: "A" };
    const response = { status: "Accepted", currentTime: at, heartbeatInterval: 60 };
    const peer = open(offerOf(version, "apply", [nullIccid]));
    const requests = peer.handle("BootNotification", response);
    return peer.receive("BootNotification", { ...boot, iccid: null }).then(() => {
      expect(requests).toEqual([boot]);
      expect(peer.written).toEqual([[3, "a-1", response]]);
      expect(peer.events.map(({ rules }) => rules)).toEqual([
        [{ profile: "legacy", rule: "null-iccid", status: "applied", matches: 1 }],
      ]);
    });
  });
});

describe("the GIR 1.5 rename of a list of SampledValues", () => {
  it.each([
    ["MeterValues", meterValues, girMeterValues],
    ["StopTransaction", stopTransaction, girStop],
  ] as const)(
    "is refused in strict in %s, and the handler never runs",
    async (action, rule, payload) => {
      const peer = open(offerOf("1.5", "strict", [rule]));
      const requests = peer.handle(action, {});
      await peer.receive(action, payload);
      expect(requests).toEqual([]);
      expect(peer.log).toEqual(["invalid-payload"]);
      expect(peer.written).toEqual([[4, "a-1", "OccurenceConstraintViolation", "", {}]]);
    },
  );

  it.each([
    ["MeterValues", meterValues, girMeterValues],
    ["StopTransaction", stopTransaction, girStop],
  ] as const)(
    "stays refused in audit in %s, which says what apply would do",
    async (action, rule, payload) => {
      const peer = open(offerOf("1.5", "audit", [rule]));
      const requests = peer.handle(action, {});
      await peer.receive(action, payload);
      expect(requests).toEqual([]);
      expect(peer.log).toEqual(["compatibility", "invalid-payload"]);
      expect(peer.events.map(({ rules }) => rules)).toEqual([
        [{ profile: "legacy", rule: rule.id, status: "would-apply", matches: 1 }],
      ]);
    },
  );

  it("moves the samples of MeterValues in apply, their parsed content kept", async () => {
    const peer = open(offerOf("1.5", "apply", [meterValues]));
    const requests = peer.handle("MeterValues", {});
    await peer.receive("MeterValues", girMeterValues);
    expect(peer.written).toEqual([[3, "a-1", {}]]);
    expect(requests).toEqual([
      { connectorId: 1, transactionId: 7, values: [{ timestamp: at, value: samples }] },
    ]);
    const [{ values }] = requests as [{ values: [{ value: unknown }] }];
    expect(textOf(values[0].value)).toBe(textOf(samples));
    expect(peer.events.map(({ rules }) => rules)).toEqual([
      [{ profile: "legacy", rule: "gir-meter-values", status: "applied", matches: 1 }],
    ]);
  });

  it("moves the samples of StopTransaction in apply, their parsed content kept", async () => {
    const peer = open(offerOf("1.5", "apply", [stopTransaction]));
    const requests = peer.handle("StopTransaction", {});
    await peer.receive("StopTransaction", girStop);
    expect(peer.written).toEqual([[3, "a-1", {}]]);
    const [request] = requests as [{ transactionData: [{ values: [{ value: unknown }] }] }];
    expect(request).toEqual({
      ...girStop,
      transactionData: [{ values: [{ timestamp: at, value: samples }] }],
    });
    expect(textOf(request.transactionData[0].values[0].value)).toBe(textOf(samples));
  });

  it("moves every list of a payload, or none", async () => {
    const peer = open(offerOf("1.5", "apply", [meterValues]));
    const requests = peer.handle("MeterValues", {});
    const second = [{ value: "99" }];
    await peer.receive("MeterValues", {
      connectorId: 1,
      values: [
        { timestamp: at, values: samples },
        { timestamp: at, values: second },
      ],
    });
    expect(requests).toEqual([
      {
        connectorId: 1,
        values: [
          { timestamp: at, value: samples },
          { timestamp: at, value: second },
        ],
      },
    ]);
  });

  it("is rejected when a meter value has both spellings, and nothing is moved", async () => {
    const peer = open(offerOf("1.5", "apply", [meterValues]));
    const requests = peer.handle("MeterValues", {});
    await peer.receive("MeterValues", {
      connectorId: 1,
      values: [{ timestamp: at, value: samples, values: samples }],
    });
    expect(requests).toEqual([]);
    expect(peer.events.map(({ rules }) => rules)).toEqual([
      [
        {
          profile: "legacy",
          rule: "gir-meter-values",
          status: "rejected",
          reason: "target-exists",
        },
      ],
    ]);
    expect(peer.log).toEqual(["compatibility", "invalid-payload"]);
  });

  it("is rejected whole when one list may move and another collides, and nothing is moved", async () => {
    const peer = open(offerOf("1.5", "apply", [meterValues]));
    const requests = peer.handle("MeterValues", {});
    await peer.receive("MeterValues", {
      connectorId: 1,
      values: [
        { timestamp: at, values: samples },
        { timestamp: at, value: samples, values: samples },
      ],
    });
    // The first list alone would move: the rule still applies to none.
    expect(requests).toEqual([]);
    expect(peer.events.map(({ rules }) => rules)).toEqual([
      [
        {
          profile: "legacy",
          rule: "gir-meter-values",
          status: "rejected",
          reason: "target-exists",
        },
      ],
    ]);
    expect(peer.log).toEqual(["compatibility", "invalid-payload"]);
    expect(peer.written).toEqual([[4, "a-1", "OccurenceConstraintViolation", "", {}]]);
  });

  it("is rejected when the list holds a signed-looking name", async () => {
    const peer = open(offerOf("1.5", "apply", [meterValues]));
    const requests = peer.handle("MeterValues", {});
    await peer.receive("MeterValues", {
      connectorId: 1,
      values: [{ timestamp: at, values: [{ value: "1", signedValue: signed }] }],
    });
    expect(requests).toEqual([]);
    expect(peer.events.map(({ rules }) => rules)).toEqual([
      [{ profile: "legacy", rule: "gir-meter-values", status: "rejected", reason: "signed-data" }],
    ]);
  });

  it("leaves a valid 1.5 MeterValues as it is", async () => {
    const peer = open(offerOf("1.5", "apply", [meterValues]));
    const requests = peer.handle("MeterValues", {});
    const valid = { connectorId: 1, values: [{ timestamp: at, value: samples }] };
    await peer.receive("MeterValues", valid);
    expect(requests).toEqual([valid]);
    expect(peer.events).toEqual([]);
  });
});
