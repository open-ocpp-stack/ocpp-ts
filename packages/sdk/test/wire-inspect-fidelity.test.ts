import { describe, expect, it } from "vite-plus/test";
import { createWireInspector } from "../src/index.js";
import type { Version, WireObservation } from "../src/index.js";
import { expectedMetadata, fidelityVectors } from "./wire-inspect-vectors.js";
import { versions } from "./wire-versions.js";

const encoder = new TextEncoder();

const rows = versions.flatMap((version) =>
  fidelityVectors.map(([label, raw]) => [version, label, raw] as [Version, string, string]),
);

describe("createWireInspector keeps the wire text unchanged", () => {
  it.each(rows)("on %s: %s", (version, _label, input) => {
    const before = input.slice();
    const observations: WireObservation[] = [];
    const errors: unknown[] = [];
    const inspector = createWireInspector({
      capture: "raw",
      onObservation: (observation) => {
        observations.push(observation);
      },
      onError: (error) => errors.push(error),
    });

    inspector.observe(input, { direction: "station-to-csms", version, encoding: "text" });

    expect(errors).toEqual([]);
    expect(observations).toHaveLength(1);
    const observation = observations[0]!;
    expect(observation.raw === input).toBe(true);
    expect(observation.truncated).toBe(false);
    expect(encoder.encode(observation.raw)).toEqual(encoder.encode(input));
    expect(observation.size).toBe(encoder.encode(input).length);
    expect(input).toBe(before);
    expect(observation.metadata).toStrictEqual(expectedMetadata(input, version));
  });

  it("reports a numeric message id without inventing one", () => {
    const observations: WireObservation[] = [];
    createWireInspector({ onObservation: (o) => void observations.push(o) }).observe(
      '[2,123,"Heartbeat",{}]',
      { direction: "station-to-csms", version: "1.6" },
    );
    expect(observations[0]!.metadata).toStrictEqual({
      messageType: 2,
      diagnostic: "invalid-message-id",
    });
  });
});
