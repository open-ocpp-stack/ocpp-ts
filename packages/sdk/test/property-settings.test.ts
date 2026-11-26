import fc from "fast-check";
import { describe, expect, it } from "vite-plus/test";

import {
  assertAsyncProperty,
  assertProperty,
  isReplay,
  propertySettings,
} from "./property-settings.js";

describe("property settings", () => {
  it("are deterministic without any variable", () => {
    expect(propertySettings({})).toEqual({ seed: 97 });
  });

  it("read the seed, path and run count to replay", () => {
    expect(
      propertySettings({
        OCPP_TS_PROPERTY_SEED: "-2147483648",
        OCPP_TS_PROPERTY_PATH: "12:0:3",
        OCPP_TS_PROPERTY_RUNS: "5",
      }),
    ).toEqual({ seed: -2147483648, path: "12:0:3", numRuns: 5 });
  });

  it.each([
    { OCPP_TS_PROPERTY_SEED: "" },
    { OCPP_TS_PROPERTY_SEED: "1.5" },
    { OCPP_TS_PROPERTY_SEED: "2147483648" },
    { OCPP_TS_PROPERTY_RUNS: "0" },
    { OCPP_TS_PROPERTY_RUNS: "many" },
    { OCPP_TS_PROPERTY_SEED: "1", OCPP_TS_PROPERTY_PATH: "1:" },
    // The path of another seed replays nothing.
    { OCPP_TS_PROPERTY_PATH: "1" },
  ])("refuse %o", (environment) => {
    expect(() => propertySettings(environment)).toThrow(/OCPP_TS_PROPERTY_/);
  });

  it.each([
    [false, { seed: 97 }],
    // Another seed alone is a full run.
    [false, { seed: 1 }],
    [true, { seed: 1, path: "12:0:3" }],
    [true, { seed: 97, numRuns: 5 }],
  ])("are a replay: %s for %o", (expected, settings) => {
    expect(isReplay(settings)).toBe(expected);
  });

  it("report and replay the shrunk counterexample", () => {
    const property = fc.property(fc.nat(), (value) => value < 100);
    const failure = (settings: ReturnType<typeof propertySettings>): string => {
      try {
        assertProperty(property, 1000, settings);
      } catch (error) {
        return String(error);
      }
      return "";
    };
    const reported = failure({ seed: 1 });
    expect(reported).toContain("Counterexample: [100]");
    const [, path] = /OCPP_TS_PROPERTY_SEED=1 OCPP_TS_PROPERTY_PATH=([\d:]+)/.exec(reported) ?? [];
    expect(path).toBeDefined();
    expect(reported).toContain("report and replay the shrunk counterexample");
    const replayed = failure({ seed: 1, path: path ?? "" });
    expect(replayed).toContain("Counterexample: [100]");
    expect(replayed).toContain("Property failed after 1 tests");
  });

  it("report and replay the counterexample of an asynchronous property", async () => {
    const property = fc.asyncProperty(fc.nat(), async (value) => (await value) < 100);
    const failure = async (settings: ReturnType<typeof propertySettings>) =>
      String(await assertAsyncProperty(property, 1000, settings).catch((error: unknown) => error));
    const reported = await failure({ seed: 1 });
    expect(reported).toContain("Counterexample: [100]");
    const [, path] = /OCPP_TS_PROPERTY_SEED=1 OCPP_TS_PROPERTY_PATH=([\d:]+)/.exec(reported) ?? [];
    expect(path).toBeDefined();
    expect(reported).toContain("report and replay the counterexample of an asynchronous property");
    expect(await failure({ seed: 1, path: path ?? "" })).toContain("failed after 1 tests");
    const holds = fc.asyncProperty(fc.nat(), async (value) => (await value) >= 0);
    expect(await assertAsyncProperty(holds, 10, { seed: 1 })).toBe(undefined);
  });

  it("report what the property objects to", () => {
    const property = fc.property(fc.nat(), (value) => {
      expect(value, "the objection").toBeLessThan(100);
    });
    let error: unknown;
    try {
      assertProperty(property, 1000, { seed: 1 });
    } catch (thrown) {
      error = thrown;
    }
    expect(error).toBeInstanceOf(Error);
    const { message, cause } = error as Error;
    expect(message).toContain("Counterexample: [100]");
    expect(message).toContain("AssertionError: the objection: expected 100 to be less than 100");
    // The reporter prints the diff of the original error from the cause.
    expect(cause).toMatchObject({ actual: 100, expected: 100 });
  });
});
