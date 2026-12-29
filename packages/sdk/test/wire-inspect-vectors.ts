import { decodeFrame } from "../src/index.js";
import type { Version, WireObservationMetadata } from "../src/index.js";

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
  ["over-long message id (refused, bounded)", `[2,"${"i".repeat(37)}","Heartbeat",{}]`],
  ["over-long action (bounded)", `[2,"a1","${"A".repeat(65)}",{}]`],
  ["over-long error code (bounded)", `[4,"a1","${"E".repeat(65)}","",{}]`],
] as const;

/** The peer's string cut after `limit` code units and marked with `…`. */
const bound = (text: string, limit: number) =>
  text.length > limit ? `${text.slice(0, limit)}…` : text;

/** The name of a string that is cut, as the metadata gives it. */
const cut = <Name extends string>(name: Name, text: string | undefined, limit: number) =>
  text !== undefined && text.length > limit ? { cut: [name] } : {};

/** What the inspector should report, derived from the codec itself. */
export function expectedMetadata(raw: string, version: Version): WireObservationMetadata {
  const result = decodeFrame(raw, { version });
  if (!result.ok) {
    const { reason, messageType, messageId } = result.diagnostic;
    return {
      ...(messageType === undefined ? {} : { messageType }),
      ...(messageId === undefined ? {} : { messageId: bound(messageId, 36) }),
      ...cut("messageId", messageId, 36),
      diagnostic: reason,
    };
  }
  const [messageType, messageId] = result.frame;
  if (messageType === 2) {
    const action = result.frame.length === 5 ? result.frame[3] : result.frame[2];
    return { messageType, messageId, action: bound(action, 64), ...cut("action", action, 64) };
  }
  if (messageType === 6) {
    const action = result.frame[2];
    return { messageType, messageId, action: bound(action, 64), ...cut("action", action, 64) };
  }
  if (messageType === 4 || messageType === 5) {
    const code = result.frame[2];
    return { messageType, messageId, errorCode: bound(code, 64), ...cut("errorCode", code, 64) };
  }
  return { messageType, messageId };
}
