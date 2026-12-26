// What an SDK station reports when TLS fails below its WebSocket (#285, T36):
// the lower-layer adapter's relay, qualified on its own by
// `lower-layer-adapter.test.ts`, cuts the stream between the station and a
// `ws` CSMS over TLS into records and corrupts one. A record corrupted during
// the handshake fails the connection attempt; one corrupted once the
// connection is open ends it with no close frame, as a network loss: neither
// is a framing fault (a code this side sent) nor invalid OCPP (answered on a
// connection that stays).
import { Buffer } from "node:buffer";

import { afterEach, describe, expect, it } from "vite-plus/test";

import WebSocket, { WebSocketServer } from "ws";

import { createStation, onEvent } from "../src/index.js";
import { wsClient } from "../src/transports/websocket/adapters/ws-client.js";
import { close } from "../src/transports/websocket/close.js";
import { connectWebSocket } from "../src/transports/websocket/connect.js";
import { RECORD, recordFaultRelay } from "./lower-layer/tls-records.js";
import type { RecordFault, TlsRecord } from "./lower-layer/tls-records.js";
import { closeAll, later, until } from "./websocket-loopback.js";
import { httpsLoopback } from "./websocket-security-fixtures.js";
import { offer16 } from "./session-peer.js";
import { tlsFixtures } from "./tls-fixtures.js";

afterEach(closeAll);

const fixtures = tlsFixtures();

/** A `ws` CSMS over TLS, behind a relay that applies `fault` to the record `select` picks. */
async function relayed(select: (record: TlsRecord) => boolean, fault: RecordFault) {
  const { https } = await httpsLoopback({ ...fixtures.server });
  const server = new WebSocketServer({ server: https, handleProtocols: () => "ocpp1.6" });
  later(() => void server.close());
  const accepted: WebSocket[] = [];
  server.on("connection", (ws) => {
    ws.on("error", () => {});
    accepted.push(ws);
  });
  const port = (https.address() as { port: number }).port;
  const relay = await recordFaultRelay({ port }, select, fault);
  later(relay.close);
  const station = createStation({ offers: [offer16] });
  const told: string[] = [];
  onEvent(station, "connection-closed", (event) =>
    told.push(
      `connection-closed ${event.code} ${event.clean ? "clean" : "not-clean"} ${event.initiator}`,
    ),
  );
  const result = await connectWebSocket(station, {
    url: `wss://127.0.0.1:${relay.port}/ocpp`,
    identity: "CP1",
    client: wsClient(WebSocket),
    security: {
      profile: 2,
      password: "0001020304050607FFFFFFFFFFFFFFFFFFFFFFFF",
      tls: { ca: fixtures.ca },
    },
    limits: { pingIntervalMs: 0 },
  });
  if (result.ok) later(() => close(result.value));
  return { result, told, accepted, applied: relay.applied };
}

const firstServerRecord = (record: TlsRecord): boolean =>
  record.direction === "toClient" && record.index === 0;

describe("an SDK station over TLS, through the record relay", () => {
  it("connects when the relay corrupts nothing", async () => {
    const { result, applied } = await relayed(() => false, { kind: "flip" });
    expect(result.ok).toBe(true);
    expect(applied()).toBeUndefined();
  });

  // A stream that ends or resets in the handshake is a `network` failure: TLS
  // said nothing. A record TLS refuses is a `tls` failure of the protocol.
  it.each<readonly [string, RecordFault, object]>([
    [
      "truncates the ServerHello",
      { kind: "truncate", bytes: 3 },
      { kind: "network", reason: "reset" },
    ],
    [
      "resets the stream at the ServerHello",
      { kind: "reset" },
      { kind: "network", reason: "reset" },
    ],
    [
      "sends plaintext HTTP in place of the ServerHello",
      { kind: "replace", bytes: Buffer.from("HTTP/1.1 400 Bad Request\r\n\r\n") },
      { kind: "tls", reason: "protocol" },
    ],
    ["flips a bit of the ServerHello", { kind: "flip" }, { kind: "tls", reason: "protocol" }],
  ])("fails the connection attempt when the relay %s", async (_case, fault, error) => {
    const { result, told, applied } = await relayed(firstServerRecord, fault);
    expect(applied()?.type).toBe(RECORD.handshake);
    expect(result).toStrictEqual({ ok: false, error });
    expect(told).toStrictEqual([]);
  });

  it("ends an open connection as a network loss when a record of the CSMS fails its integrity check", async () => {
    let armed = false;
    const { result, told, accepted, applied } = await relayed(
      (record) =>
        armed && record.direction === "toClient" && record.type === RECORD.applicationData,
      { kind: "flip" },
    );
    expect(result.ok).toBe(true);
    await until(() => accepted.length === 1);
    armed = true;
    accepted[0]?.send('[2,"1","ClearCache",{}]');
    await until(() => told.length > 0);
    expect(applied()?.type).toBe(RECORD.applicationData);
    expect(told).toStrictEqual(["connection-closed 1006 not-clean network"]);
  });
});
