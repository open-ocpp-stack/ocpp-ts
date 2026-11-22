import { describe, expect, it } from "vite-plus/test";
import { createWireInspector, decodeFrame } from "../src/index.js";
import type { Version, WireObservation, WireObservationMetadata } from "../src/index.js";

const versions = ["1.6", "2.0.1", "2.1"] as const;
const encoder = new TextEncoder();

// Each vector is observed verbatim: the inspector never parses, re-encodes or normalises it.
const vectors = [
  ["numeric message id (refused, kept)", '[2,123,"Heartbeat",{}]'],
  ["insignificant whitespace and newlines", '[ 2 ,\n\t"a1" ,\r\n "Heartbeat" , { } ]\n'],
  ["escaped unicode", '[2,"a1","DataTransfer",{"data":"caf\\u00e9 \\ud83d\\ude00"}]'],
  ["literal unicode", '[2,"a1","DataTransfer",{"data":"café 😀"}]'],
  ["key order and duplicate keys", '[2,"a1","DataTransfer",{"z":1,"a":2,"z":3}]'],
  ["huge exponent", '[2,"a1","MeterValues",{"value":1e400}]'],
  ["integer beyond 2^53", '[3,"a1",{"id":12345678901234567890}]'],
  [
    "vendor fields in payload",
    '[2,"a1","BootNotification",{"chargePointVendor":"V","x-acme":{"k":[1]}}]',
  ],
  ["invalid JSON", '[2,"a1","Heartbeat",{]'],
  ["truncated frame", '[2,"a1","Heart'],
  ["U+FFFD from a lossy binary decode", '[2,"a1","DataTransfer",{"data":"��"}]'],
  ["lone surrogate", '[2,"a1","DataTransfer",{"data":"\uD800"}]'],
  ["CALLERROR with details", '[4,"a1","GenericError","Boom",{"trace":["a","b"],"n":1.0}]'],
] as const;

const rows = versions.flatMap((version) =>
  vectors.map(([label, raw]) => [version, label, raw] as [Version, string, string]),
);

/** What the inspector should report, derived from the codec itself. */
function expectedMetadata(raw: string, version: Version): WireObservationMetadata {
  const result = decodeFrame(raw, { version });
  if (!result.ok) {
    const { reason, messageType, messageId } = result.diagnostic;
    return {
      ...(messageType === undefined ? {} : { messageType }),
      ...(messageId === undefined ? {} : { messageId }),
      diagnostic: reason,
    };
  }
  const [messageType, messageId] = result.frame;
  if (messageType === 2) {
    const action = result.frame.length === 5 ? result.frame[3] : result.frame[2];
    return { messageType, messageId, action };
  }
  if (messageType === 6) return { messageType, messageId, action: result.frame[2] };
  if (messageType === 4 || messageType === 5) {
    return { messageType, messageId, errorCode: result.frame[2] };
  }
  return { messageType, messageId };
}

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
