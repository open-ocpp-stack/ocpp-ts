// What encodeFrame does with shared references ("JSON projection" of
// docs/ocpp-j-codec.md): its walk is bounded by the objects of the frame, its
// text by the paths to them. Nothing bounds the text in the codec, and this
// pins it; a graph whose text a runtime's JSON.stringify cannot hold is too
// large for a test.
import { describe, expect, it } from "vite-plus/test";

import { decodeFrame, encodeFrame } from "../src/index.js";

const DEPTH = 10;
const LEAF = '{"value":1}';
const BRANCH = '{"left":,"right":}';

/** A chain of `DEPTH` objects, each referencing the next one twice, that counts what is read. */
function graph() {
  const listed: number[] = [];
  const read: number[] = [];
  const observe = (target: object, level: number) =>
    new Proxy(target, {
      ownKeys: (object) => {
        listed[level] = (listed[level] ?? 0) + 1;
        return Reflect.ownKeys(object);
      },
      get: (object, key, receiver) => {
        if (key !== "toJSON") read[level] = (read[level] ?? 0) + 1;
        return Reflect.get(object, key, receiver) as unknown;
      },
    });
  let payload: Record<string, unknown> = observe({ value: 1 }, 0) as Record<string, unknown>;
  for (let level = 1; level <= DEPTH; level++) {
    payload = observe({ left: payload, right: payload }, level) as Record<string, unknown>;
  }
  return { payload, listed, read };
}

describe("encodeFrame with shared references", () => {
  it("reads each object once and writes it once per path", () => {
    const { payload, listed, read } = graph();
    const result = encodeFrame([2, "1", "DataTransfer", payload], { version: "1.6" });
    if (!result.ok) throw new Error(result.message);

    expect(listed).toStrictEqual(Array.from({ length: DEPTH + 1 }, () => 1));
    expect(read).toStrictEqual([1, ...Array.from({ length: DEPTH }, () => 2)]);

    // Each level writes the one below twice: L(n + 1) = 2 L(n) + the branch.
    const paths = 2 ** DEPTH;
    const payloadLength = paths * LEAF.length + (paths - 1) * BRANCH.length;
    expect(result.raw.length).toBe('[2,"1","DataTransfer",]'.length + payloadLength);
    expect(result.raw.split(LEAF)).toHaveLength(paths + 1);
    expect(decodeFrame(result.raw, { version: "1.6" }).ok).toBe(true);
  });
});
