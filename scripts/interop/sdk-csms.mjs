// The SDK as a CSMS, for the interop harness (#29). run-sdk.mjs copies it
// into the consumer directory that consumer.mjs installs the packed SDK into,
// and runs it there: it imports only the public subpaths of the package, as
// examples/websocket-csms.ts does, never the sources.
//
//   node sdk-csms.mjs [--version 1.6|2.0.1|2.1] [--timeout-ms 30000]
//   bun sdk-csms.mjs [--version 1.6|2.0.1|2.1] [--timeout-ms 30000]
//
// It listens on 0.0.0.0 at an ephemeral port, answers the BootNotification of
// the first station, then calls Reset on it once it read the line `reset` on
// its standard input, closes and exits: 0 once the station replied to Reset,
// whatever the reply (run-sdk.mjs asserts that it is Accepted, or, on a cell
// with a listed upstream defect, that the SDK refused it), 1 when no reply
// came, on a refused handshake or after the timeout. run-sdk.mjs writes that line once
// the peer's BootNotification call returned, so the peer logs its result
// before it receives Reset in every run. Every step is one JSON line on
// stdout, which run-sdk.mjs asserts on.
//
// Under Node it serves through `ws` and node:http; under Bun through
// `Bun.serve` and bunServerAdapter, as examples/websocket-csms.ts does, and
// never loads `ws`, which the Bun consumer does not install.

import { createInterface } from "node:readline";
import { createCsms, defineOffer, onCall, onEvent, submit } from "@open-ocpp-stack/ocpp-ts/rpc";
import {
  bunServerAdapter,
  close,
  listenWebSocket,
  wsServerAdapter,
} from "@open-ocpp-stack/ocpp-ts/transports/websocket";
import { schemas as v16 } from "@open-ocpp-stack/ocpp-ts/validation/v16";
import { schemas as v201 } from "@open-ocpp-stack/ocpp-ts/validation/v201";
import { schemas as v21 } from "@open-ocpp-stack/ocpp-ts/validation/v21";

const print = (record) => process.stdout.write(JSON.stringify(record) + "\n");

// The first line: the runtime this program observes and the transport it
// serves through, which run-sdk.mjs asserts against the cell's runtime. No
// version number, so that the evidence is the same on every machine.
const { Bun } = globalThis;
const bun = process.versions.bun !== undefined;
print({
  event: "runtime",
  runtime: bun ? "bun" : "node",
  transport: bun ? "bunServerAdapter" : "wsServerAdapter",
});

/** The value of `--name`, or `fallback`. */
const option = (name, fallback) => {
  const at = process.argv.indexOf("--" + name);
  return at < 0 ? fallback : (process.argv[at + 1] ?? fallback);
};

// The Reset each edition calls, which the peer station's baseline fixture
// answers Accepted (ocpp-interop fixtures/v16/baseline/fixture.json:52,
// v201/baseline/fixture.json:67, v21/baseline/fixture.json:78): on 1.6, the
// one the M0 peer-to-peer baseline sends (docs/interop/run-ocpp16j.sh); on
// 2.0.1 and 2.1, the fixture's `resetImmediate` sample
// (v201/baseline/fixture.json:155, v21/baseline/fixture.json:200). Another
// edition is one more entry.
const calling = (version, schemas, type) => ({
  offer: defineOffer({ version, binding: "json", schemas }),
  reset: { type },
});
const editions = {
  1.6: calling("1.6", v16, "Soft"),
  "2.0.1": calling("2.0.1", v201, "Immediate"),
  2.1: calling("2.1", v21, "Immediate"),
};

const version = option("version", "1.6");
const timeoutMs = Number(option("timeout-ms", "30000"));
const edition = editions[version];
if (edition === undefined || !(timeoutMs > 0)) {
  print({ event: "error", detail: "usage: --version 1.6|2.0.1|2.1 [--timeout-ms N]" });
  process.exit(2);
}

const csms = createCsms({ offers: [edition.offer] });
let listener;
// Stops the server once the listener closed its connections.
let stop = () => {};
let finishing = false;

/** Closes the listener and its connections, then exits with `code`, once. */
const finish = (code) => {
  if (finishing) return;
  finishing = true;
  clearTimeout(timer);
  const closed = listener === undefined ? Promise.resolve() : close(listener);
  void closed.then(() => {
    stop();
    process.exit(code);
  });
};

const timer = setTimeout(() => {
  print({ event: "error", detail: "timed out after " + timeoutMs + " ms" });
  finish(1);
}, timeoutMs);

onEvent(csms, "handshake-rejected", (event) => {
  print({ event: "handshake-rejected", failure: event.failure.kind, identity: event.identity });
  // Told before the answer to the station: closing at once would cut it short.
  setTimeout(() => finish(1), 500);
});
onEvent(csms, "connection-opened", ({ identity, connectionId }) => {
  print({ event: "connection-opened", identity, connectionId });
});
onEvent(csms, "connection-closed", ({ identity, connectionId, code, clean, initiator }) => {
  print({ event: "connection-closed", identity, connectionId, code, clean, initiator });
});

// Resolved by the line `reset` on standard input, which the timeout bounds.
let onReleased;
const released = new Promise((done) => (onReleased = done));
createInterface({ input: process.stdin }).on("line", (line) => {
  if (line.trim() === "reset") onReleased();
});

// The failures of a Reset whose reply came from the station: a CALLERROR, or
// a CALLRESULT the SDK refused: the run exits 0 on them, 1 when no reply
// came. The exit code does not decide a C-mh verdict: run-sdk.mjs asserts
// « SDK Reset result is Accepted » on the printed result, pinned by the test
// « a C-mh cell whose SDK Reset result is not Accepted is a failure »
// (run-sdk.test.mjs).
const replied = new Set(["remote", "invalid-response"]);

/** Calls Reset on the station, prints its result, then ends the run. */
async function reset(session) {
  const operation = submit(session, "Reset", edition.reset);
  const result = await operation.outcome;
  print({
    event: "call-result",
    action: "Reset",
    messageId: operation.messageId,
    ok: result.ok,
    ...(result.ok ? { response: result.value } : { error: result.error.kind }),
  });
  finish(result.ok || replied.has(result.error.kind) ? 0 : 1);
}

// The listener gives each session once its `session-opened` was told
// (listen.ts, `onConnection`). The session's version is the one its
// subprotocol named during the handshake, which the JSON binding spells
// `ocpp<version>` (transports/websocket/core/subprotocol.ts). No endpoint
// event carries the subprotocol itself: the peer's `connection-opened` is
// the record of the one negotiated on the wire.
const onConnection = ({ session, identity, connectionId }) => {
  print({
    event: "session-opened",
    identity,
    connectionId,
    subprotocol: "ocpp" + session.version,
  });
  let boot;
  const response = {
    currentTime: new Date().toISOString(),
    interval: 300,
    status: "Accepted",
  };
  onCall(session, "BootNotification", (request, context) => {
    boot = context.messageId;
    print({
      event: "call-received",
      action: "BootNotification",
      messageId: boot,
      payload: request,
    });
    return response;
  });
  // Reset follows the CALLRESULT of BootNotification once the transport took
  // it, so the station has its answer before the CSMS calls it, and once the
  // harness released it.
  onEvent(session, "frame", ({ direction, messageType, messageId }) => {
    if (direction !== "outgoing" || messageType !== 3 || messageId !== boot) return;
    print({ event: "call-answered", action: "BootNotification", messageId, response });
    void released.then(() => reset(session));
  });
};

if (bun) {
  // `listenWebSocket` first: `Bun.serve` reads the frame limit it sets.
  const server = bunServerAdapter();
  listener = listenWebSocket(csms, { server, onConnection });
  const served = Bun.serve({
    port: 0,
    hostname: "0.0.0.0",
    fetch: server.fetch,
    websocket: server.websocket,
  });
  stop = () => served.stop(true);
  print({ event: "listening", port: served.port });
} else {
  // `ws` is a dependency of the Node consumer directory, not of this
  // repository's root: a specifier in a variable keeps knip from reading it
  // as one, as examples/websocket-csms.ts does.
  const modules = { http: "node:http", ws: "ws" };
  const { createServer } = await import(modules.http);
  const { WebSocketServer } = await import(modules.ws);
  const http = createServer();
  listener = listenWebSocket(csms, {
    server: wsServerAdapter(WebSocketServer, http),
    onConnection,
  });
  stop = () => {
    http.closeAllConnections();
    http.close();
  };
  http.listen(0, "0.0.0.0", () => {
    print({ event: "listening", port: http.address().port });
  });
}
