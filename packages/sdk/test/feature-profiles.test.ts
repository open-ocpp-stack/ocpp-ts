import { readFileSync } from "node:fs";
import { describe, expect, it } from "vite-plus/test";

import {
  actionCatalog,
  type FeatureProfile16,
  featureProfileOf16,
  featureProfiles16,
  parseSupportedFeatureProfiles,
} from "../src/model/index.js";
import { isDeepFrozen } from "./deep-frozen.js";

const readJson = (path: string): unknown =>
  JSON.parse(readFileSync(new URL(`../../../${path}`, import.meta.url), "utf8"));
const { bindings } = readJson("normative/inventory.json") as {
  readonly bindings: readonly {
    readonly version: string;
    readonly binding: string;
    readonly types: { readonly CALL: readonly string[] };
    readonly origins?: Readonly<Record<string, readonly string[]>>;
  }[];
};
const bindingOf = (binding: string) =>
  bindings.find((entry) => entry.version === "1.6" && entry.binding === binding);
const origins = bindingOf("json")?.origins;

// The identifiers of 1.6 §9.1.29, in its order.
const identifiers: readonly FeatureProfile16[] = [
  "Core",
  "FirmwareManagement",
  "LocalAuthListManagement",
  "Reservation",
  "SmartCharging",
  "RemoteTrigger",
];

describe("feature profiles", () => {
  it("are the six identifiers of 1.6 §9.1.29, in its order", () => {
    expect(Object.keys(featureProfiles16)).toEqual(identifiers);
  });

  it("are deeply frozen", () => {
    expect(isDeepFrozen(featureProfiles16)).toBe(true);
  });

  it("group each of the 28 core actions of the inventory in exactly one profile", () => {
    const specification = origins?.["specification"];
    expect(specification).toHaveLength(28);
    expect(Object.values(featureProfiles16).flat().toSorted()).toEqual(specification);
    // 1.6 on SOAP has the core actions only.
    expect(specification).toEqual(bindingOf("soap")?.types.CALL);
  });

  it("group the actions of the last three columns as erratum 3.2 corrects them", () => {
    expect(featureProfiles16.Reservation).toEqual(["CancelReservation", "ReserveNow"]);
    expect(featureProfiles16.SmartCharging).toEqual([
      "ClearChargingProfile",
      "GetCompositeSchedule",
      "SetChargingProfile",
    ]);
    expect(featureProfiles16.RemoteTrigger).toEqual(["TriggerMessage"]);
  });
});

describe("featureProfileOf16", () => {
  it.each(identifiers)("gives %s for each of its actions", (profile) => {
    for (const action of featureProfiles16[profile]) {
      expect([action, featureProfileOf16(action)]).toEqual([action, profile]);
    }
  });

  it("gives no profile to the 11 Security Whitepaper actions", () => {
    const whitepaper = origins?.["security-whitepaper"] ?? [];
    expect(whitepaper).toHaveLength(11);
    for (const action of whitepaper) {
      expect(actionCatalog["1.6"]).toHaveProperty(action);
      expect([action, featureProfileOf16(action)]).toEqual([action, undefined]);
    }
  });

  it("gives the 1.6 profile to a name that other versions share, as it takes no version", () => {
    for (const version of ["1.2", "1.5", "1.6", "2.0.1", "2.1"] as const) {
      expect(actionCatalog[version]).toHaveProperty("Authorize");
    }
    expect(featureProfileOf16("Authorize")).toBe("Core");
  });

  it.each([
    ["a vendor action", "VendorAction"],
    ["an action of 2.x only", "GetVariables"],
    ["an action in another case", "authorize"],
    ["a profile identifier", "Core"],
    ["an empty string", ""],
    ["an Object.prototype property", "constructor"],
    ["the prototype accessor", "__proto__"],
  ])("gives no profile to %s", (_name, action) => {
    expect(featureProfileOf16(action)).toBeUndefined();
  });
});

describe("parseSupportedFeatureProfiles", () => {
  it("reports the profiles the value names, in the order of the value", () => {
    expect(parseSupportedFeatureProfiles("RemoteTrigger,Core")).toEqual({
      profiles: ["RemoteTrigger", "Core"],
      unknown: [],
      duplicates: [],
    });
  });

  it("knows every identifier of 1.6 §9.1.29", () => {
    expect(parseSupportedFeatureProfiles(identifiers.join(","))).toEqual({
      profiles: identifiers,
      unknown: [],
      duplicates: [],
    });
  });

  it.each(["", " ", ",", " , ,"])("reports nothing for %j, which names no profile", (value) => {
    expect(parseSupportedFeatureProfiles(value)).toEqual({
      profiles: [],
      unknown: [],
      duplicates: [],
    });
  });

  it("does not add Core, which 1.6 §3.3 requires, to a value that does not name it", () => {
    expect(parseSupportedFeatureProfiles("Reservation").profiles).toEqual(["Reservation"]);
  });

  it("reports every unknown item as the value writes it, repeated ones included", () => {
    expect(
      parseSupportedFeatureProfiles("Core,Firmware Management,__proto__,X-Vendor,X-Vendor"),
    ).toEqual({
      profiles: ["Core"],
      unknown: ["Firmware Management", "__proto__", "X-Vendor", "X-Vendor"],
      duplicates: [],
    });
  });

  it("reports a profile named more than once, once among the profiles and the duplicates", () => {
    expect(parseSupportedFeatureProfiles("Core,Reservation,Core,core,Reservation")).toEqual({
      profiles: ["Core", "Reservation"],
      unknown: [],
      duplicates: ["Core", "Reservation"],
    });
  });

  it("ignores the white space around an item and the empty items", () => {
    expect(parseSupportedFeatureProfiles(" Core , ,\tRemoteTrigger\r\n, Vendor X ,")).toEqual({
      profiles: ["Core", "RemoteTrigger"],
      unknown: ["Vendor X"],
      duplicates: [],
    });
  });

  it("ignores the case, as the CiString500Type of the value does (1.6 §7.29, §7.19)", () => {
    expect(parseSupportedFeatureProfiles("CORE,smartcharging,LocalAuthlistmanagement")).toEqual({
      profiles: ["Core", "SmartCharging", "LocalAuthListManagement"],
      unknown: [],
      duplicates: [],
    });
  });

  it("separates the items on commas only", () => {
    expect(parseSupportedFeatureProfiles("Core;Reservation").unknown).toEqual(["Core;Reservation"]);
  });

  it("returns frozen lists", () => {
    const parsed = parseSupportedFeatureProfiles("Core,Core,Vendor");
    expect(isDeepFrozen(parsed)).toBe(true);
  });
});
