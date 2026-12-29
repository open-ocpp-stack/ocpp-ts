// Producer conformance: the frames of every pinned fixture, observed again
// through the wire inspector of ocpp-ts, give back the records of the fixture.

import { createWireInspector } from "@open-ocpp-stack/ocpp-ts/wire";
import type { WireObservation } from "@open-ocpp-stack/ocpp-ts/wire";
import { describe, expect, it } from "vite-plus/test";

import { traceObservation, type TraceRecord } from "../src/index.js";
import { consumerView } from "./support/consumer-view.js";
import { digestOf, manifest, readCorpus } from "./support/corpus.js";
import { readRecord, recordOf } from "./support/fidelity.js";

const FIXTURES = manifest
  .map(({ path }) => /^fixtures\/(.+)\/trace\.jsonl$/.exec(path)?.[1])
  .filter((name) => name !== undefined);

/** What a relay that carried the frame of `record` would have observed. */
function observe(record: TraceRecord, capture: "raw" | "decoded" | "metadata"): WireObservation {
  const seen: WireObservation[] = [];
  createWireInspector({
    capture,
    now: () => new Date(record.timestamp),
    onObservation: (observation) => void seen.push(observation),
  }).observe(record.raw!, {
    direction: record.direction === "cp-to-csms" ? "station-to-csms" : "csms-to-station",
    version: record.ocppVersion as "1.6",
    connection: { chargePointId: record.chargePointId },
  });
  return seen[0]!;
}

describe("the frames of the conformance corpus, observed again", () => {
  it("are those of the pinned commit", () => {
    expect(FIXTURES).toHaveLength(16);
    for (const { path, sha256 } of manifest) expect(digestOf(path), path).toBe(sha256);
  });

  describe.each(FIXTURES)("%s", (name) => {
    const originals = readCorpus(`fixtures/${name}/trace.jsonl`)
      .trimEnd()
      .split("\n")
      .map(readRecord);
    const expected: unknown = JSON.parse(readCorpus(`fixtures/${name}/expected.json`));

    it.each(["raw", "decoded"] as const)("gives the same records from a %s capture", (capture) => {
      const records = originals.map((original) =>
        recordOf(traceObservation(observe(original, capture), { content: "raw" })),
      );
      const without = records.map(({ meta: _meta, ...record }) => record);
      expect(without).toStrictEqual(originals);
      expect(consumerView(records)).toStrictEqual(expected);
    });

    it("gives the same consumer view without any content", () => {
      const records = originals.map((original) =>
        recordOf(traceObservation(observe(original, "metadata"))),
      );
      expect(consumerView(records)).toStrictEqual(expected);
    });
  });
});
