import { decodeFrame } from "../src/index.js";
import type { Version, WireObservationMetadata } from "../src/index.js";

export const versions = ["1.6", "2.0.1", "2.1"] as const;

// Each vector must be observed verbatim: never parsed, re-encoded or normalised.
export const fidelityVectors = [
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
  ["unknown vendor action", '[2,"a1","AcmeProbe",{}]'],
  ["unknown message type", '[9,"a1"]'],
] as const;

/** What the inspector should report, derived from the codec itself. */
export function expectedMetadata(raw: string, version: Version): WireObservationMetadata {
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
