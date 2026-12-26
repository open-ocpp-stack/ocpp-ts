// Looks for the secrets of the security profiles (#26) in what the SDK gives
// back: every form of a password, the lines of a private key, serialized with
// JSON.stringify, String and util.inspect. Shared by the redaction tests and
// the reconnection tests (#223).
import { inspect } from "node:util";

import { expect } from "vite-plus/test";

import type { EndpointEvent } from "../src/index.js";
import { encodeBasicAuthorization } from "../src/transports/websocket/core/basic-auth.js";

/** Every type of endpoint event, so that a test can listen to each. */
export const EVERY_EVENT_TYPE = [
  "session-opened",
  "session-ended",
  "message-queued",
  "message-observed",
  "raw-frame",
  "frame",
  "handler-error",
  "invalid-payload",
  "compatibility",
  "duplicate-call",
  "late-response",
  "unanswered-call",
  "invalid-response",
  "call-result-error",
  "overload",
  "queue-full",
  "receive-error",
  "refused-frame",
  "write-failure",
  "handshake-rejected",
  "connection-opened",
  "connection-closed",
  "logical-connection-opened",
  "logical-connection-closed",
  "reconnect-scheduled",
  "limit",
] as const satisfies readonly EndpointEvent["type"][];
// A new type of event fails to compile here until it is listed above.
export const everyType: [
  Exclude<EndpointEvent["type"], (typeof EVERY_EVENT_TYPE)[number]>,
] extends [never]
  ? true
  : never = true;

const base64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const hex = (bytes: Uint8Array) =>
  Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");

/**
 * Every form of a password that must not be found: as given, its bytes, and
 * the Basic header of each of `usernames` with it, with and without `Basic `.
 */
export function formsOf(
  password: string,
  bytes: Uint8Array,
  usernames: readonly string[],
): string[] {
  const headers = usernames.map((username) => encodeBasicAuthorization(username, bytes));
  return [
    password,
    password.toLowerCase(),
    hex(bytes),
    hex(bytes).toUpperCase(),
    base64(bytes),
    ...headers,
    ...headers.map((header) => header.slice("Basic ".length)),
    bytes.join(),
    bytes.join(", "),
  ];
}

/** Each full line of the body of a PEM: a line of it, in any serialization, is a leak. */
export const pemLines = (pem: string): string[] =>
  pem.split("\n").filter((line) => line.length === 64);

/**
 * Fails, naming the leak, when a serialization of one of `items` holds one of
 * `secrets`; gives the number of serializations searched.
 */
export function expectNoSecret(items: readonly unknown[], secrets: readonly string[]): number {
  let serialized = 0;
  for (const item of items) {
    const texts = [
      JSON.stringify(item) ?? "",
      String(item),
      inspect(item, { depth: Infinity, showHidden: true, breakLength: Infinity }),
    ];
    for (const text of texts) {
      serialized += 1;
      for (const secret of secrets) {
        if (text.includes(secret)) {
          expect.fail(`${JSON.stringify(secret)} leaks in ${text.slice(0, 200)}`);
        }
      }
    }
  }
  return serialized;
}
