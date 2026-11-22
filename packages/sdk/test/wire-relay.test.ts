import { describe, expect, it } from "vite-plus/test";
import { createWireInspector } from "../src/index.js";
import type { Version, WireDirection, WireInspector, WireObservation } from "../src/index.js";
import { expectedMetadata, fidelityVectors } from "./wire-inspect-vectors.js";
import { versions } from "./wire-versions.js";

const encoder = new TextEncoder();
const connection = Object.freeze({ chargePointId: "CP-1", sessionId: "s-1" });

/**
 * A gateway-style relay between a station and a CSMS: it shows each text
 * message to the inspector, then forwards that same string to the far side.
 * It never decodes or re-encodes what it relays.
 */
function createRelay(inspector: WireInspector, version: Version) {
  const station: string[] = [];
  const csms: string[] = [];
  const forward = (raw: string, direction: WireDirection, to: string[]) => {
    inspector.observe(raw, { direction, version, encoding: "text", connection });
    to.push(raw);
  };
  return {
    received: { station, csms },
    fromStation: (raw: string) => forward(raw, "station-to-csms", csms),
    fromCsms: (raw: string) => forward(raw, "csms-to-station", station),
  };
}

function send(relay: ReturnType<typeof createRelay>, direction: WireDirection, raw: string) {
  if (direction === "station-to-csms") {
    relay.fromStation(raw);
    return relay.received.csms;
  }
  relay.fromCsms(raw);
  return relay.received.station;
}

// Frame shapes: J16 §4.2.1-4.2.3, P4-201 §4.2.1-4.2.3, P4-21 §4.2.1-4.2.4 (types 5 and 6 on 2.1 only).
const common = [
  ["valid CALL", '[2,"a1","Heartbeat",{}]'],
  ["valid CALLRESULT", '[3,"a1",{"currentTime":"2026-01-02T03:04:05Z"}]'],
  ["valid CALLERROR", '[4,"a1","NotImplemented","",{}]'],
  ...fidelityVectors,
] as const;
const only21 = [
  ["CALLRESULTERROR", '[5,"a1","GenericError","Boom",{}]'],
  ["SEND", '[6,"a1","NotifyPeriodicEventStream",{"id":1}]'],
] as const;
const directions = ["station-to-csms", "csms-to-station"] as const;

const rows = versions.flatMap((version) =>
  [...common, ...(version === "2.1" ? only21 : [])].flatMap(([label, raw]) =>
    directions.map(
      (direction) => [version, direction, label, raw] as [Version, WireDirection, string, string],
    ),
  ),
);

describe("a relay that inspects the frames it forwards", () => {
  it.each(rows)("on %s %s: %s", (version, direction, _label, raw) => {
    const observations: WireObservation[] = [];
    const errors: unknown[] = [];
    const relay = createRelay(
      createWireInspector({
        capture: "raw",
        onObservation: (observation) => {
          observations.push(observation);
        },
        onError: (error) => errors.push(error),
      }),
      version,
    );

    const farSide = send(relay, direction, raw);

    expect(farSide).toHaveLength(1);
    // String identity first: TextEncoder maps "\uD800" and "�" to the same bytes.
    expect(farSide[0]).toBe(raw);
    expect(encoder.encode(farSide[0])).toEqual(encoder.encode(raw));
    expect(errors).toEqual([]);
    expect(observations).toHaveLength(1);
    const observation = observations[0]!;
    expect(observation.direction).toBe(direction);
    expect(observation.version).toBe(version);
    expect(observation.encoding).toBe("text");
    expect(observation.connection).toBe(connection);
    expect(observation.metadata).toStrictEqual(expectedMetadata(raw, version));
    expect(observation.raw).toBe(raw);
    expect(encoder.encode(observation.raw)).toEqual(encoder.encode(raw));
    expect(observation.size).toBe(encoder.encode(raw).length);
    expect(observation.truncated).toBe(false);
  });

  it("forwards metadata-only observations without raw text", () => {
    const observations: WireObservation[] = [];
    const relay = createRelay(
      createWireInspector({ onObservation: (o) => void observations.push(o) }),
      "2.0.1",
    );
    const raw = '[2,"a1","BootNotification",{"chargePointVendor":"V","x-acme":1}]';

    relay.fromStation(raw);

    expect(relay.received.csms).toEqual([raw]);
    expect(observations[0]!.raw).toBeUndefined();
    expect(observations[0]!.size).toBe(encoder.encode(raw).length);
    expect(observations[0]!.truncated).toBe(false);
    expect(observations[0]!.metadata).toStrictEqual({
      messageType: 2,
      messageId: "a1",
      action: "BootNotification",
    });
  });

  it("keeps forwarding when the observer throws", () => {
    const boom = new Error("observer failed");
    const errors: unknown[] = [];
    const relay = createRelay(
      createWireInspector({
        onObservation: () => {
          throw boom;
        },
        onError: (error) => errors.push(error),
      }),
      "1.6",
    );
    const call = '[2,"a1","Heartbeat",{}]';
    const result = '[3,"a1",{"currentTime":"2026-01-02T03:04:05Z"}]';

    relay.fromStation(call);
    relay.fromCsms(result);

    expect(relay.received.csms).toEqual([call]);
    expect(relay.received.station).toEqual([result]);
    expect(errors).toEqual([boom, boom]);
  });

  it("keeps forwarding when the observer rejects", async () => {
    const boom = new Error("observer rejected");
    const errors: unknown[] = [];
    const relay = createRelay(
      createWireInspector({
        onObservation: () => Promise.reject(boom),
        onError: (error) => errors.push(error),
      }),
      "2.1",
    );
    const call = '[2,"a1","Heartbeat",{}]';
    const send6 = '[6,"a2","NotifyPeriodicEventStream",{"id":1}]';

    relay.fromStation(call);
    relay.fromCsms(send6);
    expect(relay.received.csms).toEqual([call]);
    expect(relay.received.station).toEqual([send6]);

    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(errors).toEqual([boom, boom]);
    expect(relay.received.csms).toEqual([call]);
  });
});
