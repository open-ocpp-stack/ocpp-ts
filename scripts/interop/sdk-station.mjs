// The SDK as a station, for the interop harness (#29). run-sdk.mjs copies it
// into the consumer directory that consumer.mjs installs the packed SDK into,
// and runs it there: it imports only the public subpaths of the package, as
// examples/websocket-station.ts does, never the sources.
//
//   node sdk-station.mjs --url ws://127.0.0.1:PORT/ocpp --boot JSON [--version 1.6|2.0.1|2.1] [--timeout-ms 30000]
//   bun sdk-station.mjs (the same options)
//
// It connects as OT-FABRIC-TEST-001, the identity the peers' baseline fixture
// lists (ocpp-interop fixtures/*/baseline/fixture.json:8), sends the
// BootNotification `--boot` gives, answers the CSMS's Reset Accepted, and
// closes once that answer is out and the line `close` came on its standard
// input, then exits: 0 when BootNotification was Accepted and Reset
// answered, 1 on any other outcome or after the timeout, 2 on a usage error.
// run-sdk.mjs has the peer call Reset once this program printed its
// BootNotification result, and writes `close` once that call returned: a
// close as soon as the answer is out races the peer's control socket, whose
// call then reports connection-lost. Every step is one JSON line on stdout,
// which run-sdk.mjs asserts on.
//
// Under Node it connects through `ws`; under Bun through Bun's global
// WebSocket (globalClient), as examples/websocket-station.ts does, and never
// loads `ws`, which the Bun consumer does not install.

import { createInterface } from "node:readline";
import { createStation, defineOffer, onCall, onEvent, submit } from "@open-ocpp-stack/ocpp-ts/rpc";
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

// The first line: the runtime this program observes and the client it
// connects through, which run-sdk.mjs asserts against the cell's runtime. No
// version number, so that the evidence is the same on every machine.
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

// What each edition offers, and how it answers the CSMS's Reset: Accepted,
// as the peer station's baseline fixture does (ocpp-interop
// fixtures/v16/baseline/fixture.json:52, v201/baseline/fixture.json:67,
// v21/baseline/fixture.json:78). Another edition is one more entry.
const answering = (version, schemas) => ({
  offer: defineOffer({ version, binding: "json", schemas }),
  resetAnswer: { status: "Accepted" },
});
const editions = {
  1.6: answering("1.6", v16),
  "2.0.1": answering("2.0.1", v201),
  2.1: answering("2.1", v21),
};

const identity = "OT-FABRIC-TEST-001";
const version = option("version", "1.6");
const url = option("url", undefined);
const timeoutMs = Number(option("timeout-ms", "30000"));
const edition = editions[version];
let boot;
try {
  boot = JSON.parse(option("boot", "null"));
} catch {
  boot = null;
}
if (edition === undefined || url === undefined || boot === null || !(timeoutMs > 0)) {
  print({
    event: "error",
    detail: "usage: --url URL --boot JSON [--version 1.6|2.0.1|2.1] [--timeout-ms N]",
  });
  process.exit(2);
}

const station = createStation({ offers: [edition.offer] });
let connection;
let finishing = false;
// Whether the CSMS accepted the BootNotification: the exit code once the
// Reset answer is out.
let accepted = false;

/** Closes the connection, if any, then exits with `code`, once. */
const finish = (code) => {
  if (finishing) return;
  finishing = true;
  clearTimeout(timer);
  const closed = connection === undefined ? Promise.resolve() : close(connection);
  void closed.then(() => process.exit(code));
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

onEvent(station, "connection-opened", ({ identity: opened, connectionId }) => {
  print({ event: "connection-opened", identity: opened, connectionId });
});
onEvent(
  station,
  "connection-closed",
  ({ identity: closed, connectionId, code, clean, initiator }) => {
    print({ event: "connection-closed", identity: closed, connectionId, code, clean, initiator });
  },
);

// `ws` is a dependency of the Node consumer directory, not of this
// repository's root: a specifier in a variable keeps knip from reading it as
// one, as examples/websocket-station.ts does.
const modules = { ws: "ws" };
const client = bun ? globalClient() : wsClient((await import(modules.ws)).default);
const connected = await connectWebSocket(station, { url, identity, client });
if (!connected.ok) {
  print({ event: "connect-failed", failure: connected.error.kind });
  finish(1);
} else {
  connection = connected.value;
  const { session } = connection;
  // The session's version is the one its subprotocol named during the
  // handshake, which the JSON binding spells `ocpp<version>`
  // (transports/websocket/core/subprotocol.ts). No endpoint event carries the
  // subprotocol itself: the peer's `connection-opened` is the record of the
  // one negotiated on the wire.
  print({
    event: "session-opened",
    identity,
    connectionId: connection.connectionId,
    subprotocol: "ocpp" + session.version,
  });

  let reset;
  onCall(session, "Reset", (request, context) => {
    reset = context.messageId;
    print({ event: "call-received", action: "Reset", messageId: reset, payload: request });
    return edition.resetAnswer;
  });
  // The connection closes once the transport took the CALLRESULT of Reset,
  // so that the close cannot cut that answer short, and once the harness
  // released it, so that the peer's call has returned.
  onEvent(session, "frame", ({ direction, messageType, messageId }) => {
    if (direction !== "outgoing" || messageType !== 3 || messageId !== reset) return;
    print({ event: "call-answered", action: "Reset", messageId, response: edition.resetAnswer });
    void released.then(() => finish(accepted ? 0 : 1));
  });

  const operation = submit(session, "BootNotification", boot);
  const result = await operation.outcome;
  print({
    event: "call-result",
    action: "BootNotification",
    messageId: operation.messageId,
    ok: result.ok,
    ...(result.ok ? { response: result.value } : { error: result.error.kind }),
  });
  accepted = result.ok && result.value.status === "Accepted";
  if (!accepted) finish(1);
}
