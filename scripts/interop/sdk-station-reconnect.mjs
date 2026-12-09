// The SDK as a station that reconnects, for the interop harness (#29).
// run-sdk.mjs copies it into the consumer directory that consumer.mjs
// installs the packed SDK into, and runs it there, as it does
// sdk-station.mjs: it imports only the public subpaths of the package.
//
//   node sdk-station-reconnect.mjs --url ws://127.0.0.1:PORT/ocpp --boot JSON [--version 1.6|2.0.1|2.1] [--timeout-ms 90000]
//   bun sdk-station-reconnect.mjs (the same options)
//
// It connects as OT-FABRIC-TEST-001 with `reconnect` on, and sends the
// BootNotification `--boot` gives on each session it opens: the SDK sends
// none on its own (docs/websocket.md, the handle across connections), and
// the CSMS it reconnects to is a fresh peer. run-sdk.mjs kills the first
// peer once this program printed its first BootNotification result, starts a
// second one on the same port, and writes `close` on its standard input
// once the second result is out. It then closes and exits: 0 when both
// BootNotifications were Accepted, 1 on any other outcome, a third session
// included, or after the timeout, 2 on a usage error.
//
// Every line on stdout is the same in every run of the same pins: one
// `connection-opened`, `session-opened`, `call-result` and
// `connection-closed` per connection, and the `reconnect-scheduled` of the
// first attempt only. How many attempts the second peer refuses while it
// boots varies, and so does the delay before it accepts one: both go to
// stderr, never to the evidence.
//
// Under Node it connects through `ws`; under Bun through Bun's global
// WebSocket (globalClient), as sdk-station.mjs does.

import { createInterface } from "node:readline";
import { createStation, defineOffer, onEvent, submit } from "@open-ocpp-stack/ocpp-ts/rpc";
import {
  close,
  connectWebSocket,
  globalClient,
  wsClient,
} from "@open-ocpp-stack/ocpp-ts/transports/websocket";
import { schemas as v16 } from "@open-ocpp-stack/ocpp-ts/validation/v16";
import { schemas as v201 } from "@open-ocpp-stack/ocpp-ts/validation/v201";
import { schemas as v21 } from "@open-ocpp-stack/ocpp-ts/validation/v21";

const print = (record) => process.stdout.write(JSON.stringify(record) + "\n");
const note = (record) => process.stderr.write(JSON.stringify(record) + "\n");

// The first line, as in sdk-station.mjs: run-sdk.mjs asserts it against the
// cell's runtime.
const bun = process.versions.bun !== undefined;
print({
  event: "runtime",
  runtime: bun ? "bun" : "node",
  transport: bun ? "globalClient" : "wsClient",
});

/** The value of `--name`, or `fallback`. */
const option = (name, fallback) => {
  const at = process.argv.indexOf("--" + name);
  return at < 0 ? fallback : (process.argv[at + 1] ?? fallback);
};

const offers = {
  1.6: defineOffer({ version: "1.6", binding: "json", schemas: v16 }),
  "2.0.1": defineOffer({ version: "2.0.1", binding: "json", schemas: v201 }),
  2.1: defineOffer({ version: "2.1", binding: "json", schemas: v21 }),
};

// A constant delay, with no random part (unlike retryBackOff): the delay of
// the first attempt is in the evidence, and must not change between runs.
const reconnectDelayMs = 500;

const identity = "OT-FABRIC-TEST-001";
const version = option("version", "1.6");
const url = option("url", undefined);
const timeoutMs = Number(option("timeout-ms", "90000"));
const offer = offers[version];
let boot;
try {
  boot = JSON.parse(option("boot", "null"));
} catch {
  boot = null;
}
if (offer === undefined || url === undefined || boot === null || !(timeoutMs > 0)) {
  print({
    event: "error",
    detail: "usage: --url URL --boot JSON [--version 1.6|2.0.1|2.1] [--timeout-ms N]",
  });
  process.exit(2);
}

const station = createStation({ offers: [offer] });
let connection;
let finishing = false;

/** Closes the connection, if any, then exits with `code`, once. */
const finish = (code) => {
  if (finishing) return;
  finishing = true;
  clearTimeout(timer);
  const closed = connection === undefined ? Promise.resolve() : close(connection);
  void closed.then(
    () => process.exit(code),
    (error) => {
      print({ event: "error", detail: "close: " + String(error) });
      process.exit(1);
    },
  );
};

const timer = setTimeout(() => {
  print({ event: "error", detail: "timed out after " + timeoutMs + " ms" });
  finish(1);
}, timeoutMs);

// Resolved by the line `close` on standard input, which the timeout bounds.
let onReleased;
const released = new Promise((done) => (onReleased = done));
createInterface({ input: process.stdin }).on("line", (line) => {
  if (line.trim() === "close") onReleased();
});

// Timing, for stderr only: when the first connection was lost, and how many
// attempts the reconnection took.
let lostAt;
let attempts = 0;

onEvent(station, "connection-opened", ({ identity: opened, connectionId }) => {
  print({ event: "connection-opened", identity: opened, connectionId });
  if (lostAt !== undefined) {
    note({ event: "reconnected", afterMs: Math.round(performance.now() - lostAt), attempts });
    lostAt = undefined;
  }
});
onEvent(
  station,
  "connection-closed",
  ({ identity: closed, connectionId, code, clean, initiator }) => {
    print({ event: "connection-closed", identity: closed, connectionId, code, clean, initiator });
    if (!finishing && lostAt === undefined) lostAt = performance.now();
  },
);
onEvent(station, "reconnect-scheduled", ({ identity: scheduled, attempt, delay }) => {
  attempts = attempt;
  note({ event: "reconnect-scheduled", attempt, delay });
  if (attempt === 1) print({ event: "reconnect-scheduled", identity: scheduled, attempt, delay });
});

// The connections whose session sent its BootNotification, by id: the first
// session opens before connectWebSocket returns, the others from the
// endpoint's `session-opened`, where the handle gives the new session.
const begun = new Set();

/** Sends the BootNotification of one session, then waits or exits. */
const begin = async (session, connectionId) => {
  if (begun.has(connectionId)) return;
  begun.add(connectionId);
  const ordinal = begun.size;
  // The session's version is the one its subprotocol named during the
  // handshake, as in sdk-station.mjs.
  print({
    event: "session-opened",
    identity,
    connectionId,
    subprotocol: "ocpp" + session.version,
  });
  if (ordinal > 2) {
    print({ event: "error", detail: "a third session opened" });
    finish(1);
    return;
  }
  const operation = submit(session, "BootNotification", boot);
  const result = await operation.outcome;
  print({
    event: "call-result",
    action: "BootNotification",
    messageId: operation.messageId,
    ok: result.ok,
    ...(result.ok ? { response: result.value } : { error: result.error.kind }),
  });
  if (!result.ok || result.value.status !== "Accepted") finish(1);
  else if (ordinal === 2) void released.then(() => finish(0));
};

onEvent(station, "session-opened", ({ connectionId }) => {
  if (connection !== undefined && !finishing) void begin(connection.session, connectionId);
});

// `ws` is a dependency of the Node consumer directory only, as in
// sdk-station.mjs.
const modules = { ws: "ws" };
const client = bun ? globalClient() : wsClient((await import(modules.ws)).default);
const connected = await connectWebSocket(station, {
  url,
  identity,
  client,
  reconnect: { backoff: () => reconnectDelayMs },
});
if (!connected.ok) {
  print({ event: "connect-failed", failure: connected.error.kind });
  finish(1);
} else {
  connection = connected.value;
  void begin(connection.session, connection.connectionId);
}
