// A client adapter that holds texts back (the simulator's network simulation,
// open-ocpp-stack/ocpp-ts#111) proves through `sendWithCompletion` that a text
// never left: the CALL fails as `transport`, not handed over, so its owner may
// keep it; any other completion error leaves the outcome unknown.
import { describe, expect, it } from "vite-plus/test";

import { NotTransmittedError, call, createStation } from "../src/index.js";
import { createVirtualTime } from "../src/testing/index.js";
import type { ClientAdapter } from "../src/transports/websocket/core/client.js";
import type { ClientSocket } from "../src/transports/websocket/core/socket.js";
import { connectWebSocket } from "../src/transports/websocket/connect.js";
import { offer16 } from "./session-peer.js";

async function heartbeatFailingWith(error: Error) {
  const time = createVirtualTime();
  const station = createStation({ offers: [offer16], ...time });
  const socket: ClientSocket = {
    readyState: 1,
    protocol: "ocpp1.6",
    send: () => {},
    sendWithCompletion: (_text, done) => queueMicrotask(() => done(error)),
    close: () => {},
    listen: () => {},
  };
  const client: ClientAdapter = {
    open(_url, _protocols, _limits, done) {
      queueMicrotask(() => done({ kind: "open", socket }));
      return () => {};
    },
  };
  const connected = await connectWebSocket(station, { url: "ws://h", identity: "CP1", client });
  if (!connected.ok) throw new Error("Not connected");
  return call(connected.value.session, "Heartbeat", {});
}

describe("a write the socket says it did not send", () => {
  it("fails the CALL as transport on a NotTransmittedError", async () => {
    const result = await heartbeatFailingWith(new NotTransmittedError("held back"));
    expect(result).toMatchObject({ ok: false, error: { kind: "transport" } });
  });

  it("leaves the outcome unknown on any other error", async () => {
    const result = await heartbeatFailingWith(new Error("reset"));
    expect(result).toMatchObject({
      ok: false,
      error: { kind: "outcome-unknown", reason: "transport" },
    });
  });
});
