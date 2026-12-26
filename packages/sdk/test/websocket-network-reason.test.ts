// Why a connection failed (#450), from an error of the runtime to what each public
// entry point gives, through the `error` and `close` handlers of `wsClient` on the real
// `WebSocket` of ws. The name resolution fails as the test says: no DNS is asked.
import type { LookupFunction } from "node:net";

import { describe, expect, it } from "vite-plus/test";

import WebSocket from "ws";

import { createStation } from "../src/index.js";
import { connectLab } from "../src/lab/index.js";
import { connectWebSocket, wsClient } from "../src/transports/websocket/index.js";
import type { ClientAdapter } from "../src/transports/websocket/index.js";
import { offer16 } from "./session-peer.js";

const HOST = "csms.example.com";
const ADDRESS = "192.0.2.1";

/** The client adapter of a `ws` whose connections all fail with this code. */
function failingWith(code: string): ClientAdapter {
  const lookup: LookupFunction = (_host, _options, done) => {
    const error = new Error(`connect ${code} ${ADDRESS}:80 (${HOST})`);
    Object.assign(error, { code, address: ADDRESS, hostname: HOST });
    setImmediate(() => done(error, "", 4));
  };
  return wsClient(
    class extends WebSocket {
      constructor(url: string, protocols: string[], options: object) {
        super(url, protocols, { ...options, lookup });
      }
    },
  );
}

const url = `ws://${HOST}/ocpp`;
const entries: [string, (client: ClientAdapter) => Promise<unknown>][] = [
  [
    "connectWebSocket",
    (client) =>
      connectWebSocket(createStation({ offers: [offer16] }), { url, identity: "CP1", client }),
  ],
  ["connectLab", (client) => connectLab({ url, client, protocols: ["ocpp1.6"] })],
];

describe.each(entries)("%s over the ws client adapter", (_name, connect) => {
  it.each([
    ["ECONNREFUSED", { kind: "network", reason: "refused" }],
    ["ENOTFOUND", { kind: "network", reason: "name-not-resolved" }],
    ["EMFILE", { kind: "network" }],
  ])("tells %s as %o, and nothing else of the error", async (code, error) => {
    // Strict: neither a message, an address, nor an undefined `reason`.
    expect(await connect(failingWith(code))).toStrictEqual({ ok: false, error });
  });

  it("drops a reason that an adapter makes up", async () => {
    const client: ClientAdapter = {
      open(_url, _protocols, _limits, done) {
        done({ kind: "network", reason: `connect ECONNREFUSED ${ADDRESS}` as never });
        return () => {};
      },
    };
    expect(await connect(client)).toStrictEqual({ ok: false, error: { kind: "network" } });
  });
});
