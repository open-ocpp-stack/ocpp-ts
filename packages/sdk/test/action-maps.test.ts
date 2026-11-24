import { describe, expect, it } from "vite-plus/test";

import { actionCatalog as generatedCatalog } from "../src/model/generated/actions.js";
import { actionCatalog } from "../src/model/index.js";

describe("action catalog", () => {
  it("re-exports the generated catalog", () => {
    expect(actionCatalog).toEqual(generatedCatalog);
    expect(Object.keys(actionCatalog)).toEqual(["1.2", "1.5", "1.6", "2.0.1", "2.1"]);
  });

  it("is deeply frozen", () => {
    const stream = actionCatalog["2.1"].NotifyPeriodicEventStream;
    expect(Object.isFrozen(actionCatalog)).toBe(true);
    expect(Object.isFrozen(actionCatalog["2.1"])).toBe(true);
    expect(Object.isFrozen(stream)).toBe(true);
    expect(Object.isFrozen(stream.SEND)).toBe(true);
    expect(Object.isFrozen(stream.SEND[0])).toBe(true);
    expect(() => {
      (stream.SEND as unknown as unknown[]).push({ sender: "csms", receiver: "station" });
    }).toThrow(TypeError);
    expect(() => {
      (stream.SEND[0] as { sender: string }).sender = "csms";
    }).toThrow(TypeError);
    expect(stream.SEND).toEqual([{ sender: "station", receiver: "csms" }]);
  });
});
