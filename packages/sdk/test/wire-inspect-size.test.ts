// The size and the cut of an observation, with the byte counter of the runtime and
// with the scan that replaces it where there is none, as in a browser (#416).
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { createWireInspector } from "../src/index.js";
import type { WireInspectorOptions, WireObservation } from "../src/index.js";
import { fidelityVectors } from "./wire-inspect-vectors.js";

const texts = [
  ...fidelityVectors.map(([, raw]) => raw),
  "",
  "aé€😀",
  "\uDC00a",
  "\uD83D\uD83D\uDE00\uDE00",
  "a\uD800",
];

function observe(raw: string, options: WireInspectorOptions): WireObservation {
  const observations: WireObservation[] = [];
  createWireInspector({
    ...options,
    now: () => new Date(0),
    onObservation: (observation) => void observations.push(observation),
  }).observe(raw, { direction: "station-to-csms", version: "2.1" });
  expect(observations).toHaveLength(1);
  return observations[0]!;
}

describe("the size of an observation", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it.each([
    ["no Buffer", undefined],
    ["a Buffer without byteLength", {}],
  ])("is the same with %s", (_label, scope) => {
    for (const raw of texts) {
      const size = new TextEncoder().encode(raw).length;
      for (const options of [
        {},
        ...[0, 1, 2, 3, 5, 8, size - 1, size, size + 1]
          .filter((limit) => limit >= 0)
          .map((maxRawLength) => ({ capture: "raw", maxRawLength }) as const),
      ]) {
        const native = observe(raw, options);
        vi.stubGlobal("Buffer", scope);
        const portable = observe(raw, options);
        vi.unstubAllGlobals();
        expect(portable).toStrictEqual(native);
        expect(native.size).toBe(size);
      }
    }
  });

  it("keeps the byte counter found when the inspector was created", () => {
    const sizes: number[] = [];
    const inspector = createWireInspector({ onObservation: ({ size }) => void sizes.push(size) });
    vi.stubGlobal("Buffer", { byteLength: () => -1 });
    inspector.observe('[3,"é",{}]', { direction: "station-to-csms", version: "2.1" });
    expect(sizes).toEqual([11]);
  });

  it("comes from the byte counter of the runtime where there is one", () => {
    const byteLength = vi.spyOn(Buffer, "byteLength");
    observe('[3,"a1",{}]', {});
    expect(byteLength).toHaveBeenCalledTimes(1);
  });
});
