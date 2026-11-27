// What the events keep of the strings of the peer (#28): no pointer built from
// the keys of its payload reaches an event, and the capture still gets them.
import { describe, expect, it } from "vite-plus/test";

import { defineCustomData } from "../src/validation/index.js";
import { internalsOf, profile, rulesOf } from "./compatibility-offer.js";
import { open } from "./compatibility-peer.js";

const { removeNull } = rulesOf("incoming-request", "BootNotification");
const customData = [
  defineCustomData({
    vendorId: "acme",
    schema: {
      $schema: "http://json-schema.org/draft-06/schema#",
      properties: { "vendor-secret-abc": { type: "string" } },
    },
  }),
];
// Valid for the schema, `customData` being open, and refused by the registry, which
// runs after it. The path to the inner `customData` goes through a key that no schema
// declares, as the registry walks the payload's own keys.
const payload = {
  reason: "PowerUp",
  chargingStation: {
    model: "A",
    vendorName: "Example",
    customData: {
      vendorId: "acme",
      "secret-key-xyz": { customData: { vendorId: "acme", "vendor-secret-abc": 5 } },
    },
  },
};
const secrets = ["secret-key-xyz", "vendor-secret-abc"];

describe("the compatibility event", () => {
  it.each(["audit", "apply"] as const)(
    "names no key of the peer in its failure, which the capture gets whole, in %s",
    async (mode) => {
      const compatibility = {
        mode,
        profiles: [profile("2.0.1", [removeNull("/chargingStation/serialNumber")])],
      };
      const peer = open(internalsOf("2.0.1", compatibility, { customData }));
      await peer.receive("BootNotification", payload);
      const [event] = peer.events;
      const [captured] = peer.captured;
      expect(event?.failure?.diagnostics.length).toBeGreaterThan(0);
      for (const diagnostic of event?.failure?.diagnostics ?? []) {
        expect(diagnostic).not.toHaveProperty("instancePath");
        expect(Object.isFrozen(diagnostic)).toBe(true);
      }
      expect(Object.isFrozen(event?.failure)).toBe(true);
      const told = JSON.stringify(peer.events);
      for (const secret of secrets) expect(told).not.toContain(secret);

      // The capture has the failure as validation gave it, paths included.
      const raw = JSON.stringify(captured?.failure);
      for (const secret of secrets) expect(raw).toContain(secret);
      expect(captured?.event).toBe(event);
      expect(captured?.failure?.diagnostics.map(({ keyword }) => keyword)).toEqual(
        event?.failure?.diagnostics.map(({ keyword }) => keyword),
      );
    },
  );
});
