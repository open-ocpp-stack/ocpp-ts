import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type * as Decode from "../src/wire/decode.js";
import { createWireInspector } from "../src/index.js";
import type { WireInspectorOptions } from "../src/index.js";

// Counts every call the inspector makes to the codec; the mock stays in this file.
const decodes = vi.hoisted(() => ({ count: 0 }));
vi.mock("../src/wire/decode.js", async (importOriginal) => {
  const original = await importOriginal<typeof Decode>();
  return {
    ...original,
    decodeFrame: (...args: Parameters<typeof original.decodeFrame>) => {
      decodes.count += 1;
      return original.decodeFrame(...args);
    },
  };
});

const frames = [
  '[2,"a1","Heartbeat",{}]',
  '[3,"a1",{"currentTime":"2026-01-02T03:04:05Z"}]',
  '[4,"a1","GenericError","Boom",{}]',
  '[2,"a1","Heartbeat",{]',
  '[2,"a1","Heart',
] as const;
const context = { direction: "station-to-csms", version: "2.0.1" } as const;

beforeEach(() => {
  decodes.count = 0;
});

describe("a disabled wire inspector", () => {
  it("never decodes nor reads the clock without onObservation", () => {
    const now = vi.fn(() => new Date("2026-01-02T03:04:05.678Z"));
    const onError = vi.fn();
    const inspector = createWireInspector({ capture: "raw", now, onError });

    for (const raw of frames) inspector.observe(raw, context);

    expect(decodes.count).toBe(0);
    expect(now).not.toHaveBeenCalled();
    expect(onError).not.toHaveBeenCalled();
  });

  it("never decodes nor reads the clock when onObservation is not a function", () => {
    const now = vi.fn(() => new Date("2026-01-02T03:04:05.678Z"));
    const onError = vi.fn();
    // Runtime-only case: a JavaScript caller or a deserialized config passes null.
    const onObservation = null as unknown as NonNullable<WireInspectorOptions["onObservation"]>;
    const inspector = createWireInspector({ capture: "raw", now, onError, onObservation });

    for (const raw of frames) inspector.observe(raw, context);

    expect(decodes.count).toBe(0);
    expect(now).not.toHaveBeenCalled();
    expect(onError).not.toHaveBeenCalled();
  });

  it("never decodes when created without options", () => {
    const inspector = createWireInspector();

    for (const raw of frames) inspector.observe(raw, context);

    expect(decodes.count).toBe(0);
  });

  it("decodes exactly once per observe once enabled, so the spy sees calls", () => {
    const now = vi.fn(() => new Date("2026-01-02T03:04:05.678Z"));
    const onObservation = vi.fn();
    const inspector = createWireInspector({ now, onObservation });

    for (const raw of frames) inspector.observe(raw, context);

    expect(decodes.count).toBe(frames.length);
    expect(now).toHaveBeenCalledTimes(frames.length);
    expect(onObservation).toHaveBeenCalledTimes(frames.length);
  });

  it("decodes exactly once per observe when it hands the result over", () => {
    const onObservation = vi.fn<NonNullable<WireInspectorOptions["onObservation"]>>();
    const inspector = createWireInspector({ capture: "decoded", onObservation });

    for (const raw of frames) inspector.observe(raw, context);

    expect(onObservation.mock.calls.map(([{ decoded }]) => decoded?.raw)).toEqual(frames);
    expect(decodes.count).toBe(frames.length);
  });
});
