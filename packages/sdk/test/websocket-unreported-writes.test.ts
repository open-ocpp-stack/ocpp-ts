// maxBufferedBytes over a real socket (#283): the WHATWG `WebSocket` of the
// runtime (`globalClient`) does not tell when it wrote a text, and holds what
// a peer that never reads leaves unsent. Past the bound, the SDK refuses the
// next text and ends the connection itself: this runtime has no `terminate`,
// so its close frame queues behind the backlog, and the close bound
// (`handshakeTimeoutMs`) ends the connection as abandoned. What the kernel
// buffers take differs between systems: the test asserts the events, never a
// byte count.
import type { SendPayloadOf } from "../src/model/index.js";
import { afterEach, describe, expect, it } from "vite-plus/test";

import { createStation, onEvent, send } from "../src/index.js";
import type { EndpointEvent } from "../src/index.js";
import { globalClient } from "../src/transports/websocket/adapters/global-client.js";
import { close } from "../src/transports/websocket/close.js";
import { connectWebSocket } from "../src/transports/websocket/connect.js";
import { closeAll, later, stalledPeer, until } from "./websocket-loopback.js";
import { delayed } from "./samples/delayed-client.js";
import { offer21, unwrap } from "./session-peer.js";

afterEach(closeAll);

/** The bound: 64 KiB. */
const bound = 64 * 1024;
/** About 25 KB of UTF-8 per SEND, under the bound: the values within their 2500 characters. */
const stream: SendPayloadOf<"2.1", "NotifyPeriodicEventStream"> = {
  id: 0,
  pending: 0,
  basetime: "2026-01-01T00:00:00Z",
  data: [
    { t: 0, v: "x".repeat(2500) },
    ...Array.from({ length: 9 }, (_, t) => ({ t: t + 1, v: "x".repeat(2500) })),
  ],
};
const size = stream.data.length * 2500;
/** Well past what the loopback kernel buffers take, on macOS as on Linux. */
const most = 32 * 1024 * 1024;

describe("a station through globalClient, against a peer that never reads", () => {
  it("ends the connection with limit write once the stalled peer's backlog passes the bound", async () => {
    const peer = await stalledPeer();
    const station = createStation({ offers: [offer21] });
    const told: EndpointEvent[] = [];
    for (const type of ["limit", "session-ended", "connection-closed"] as const) {
      onEvent(station, type, (event) => void told.push(event));
    }
    const connection = unwrap(
      await connectWebSocket(station, {
        url: `${peer.url}/ocpp`,
        identity: "CP1",
        client: globalClient(),
        limits: { pingIntervalMs: 0, handshakeTimeoutMs: 200, maxBufferedBytes: bound },
      }),
    );
    later(() => close(connection));

    // Each turn of the event loop lets the runtime hand what it holds to the
    // kernel, until the kernel buffers are full and the peer still reads none.
    let taken = 0;
    let refused: unknown;
    while (taken * size < most && refused === undefined) {
      const result = await send(connection.session, "NotifyPeriodicEventStream", stream);
      if (result.ok) taken += 1;
      else refused = result.error;
      await new Promise((resolve) => setImmediate(resolve));
    }
    // More texts were taken than the bound holds: the socket sent some before
    // its backlog grew.
    expect(taken * size).toBeGreaterThan(bound);
    expect(refused).toMatchObject({
      kind: "transport",
      cause: { name: "NotTransmittedError", message: "The WebSocket holds too many bytes unsent" },
    });
    await until(() => told.some(({ type }) => type === "connection-closed"), 5000);
    expect(told.map(({ type }) => type)).toStrictEqual([
      "limit",
      "session-ended",
      "connection-closed",
    ]);
    expect(told[0]).toMatchObject({ bound: "write" });
    expect(told[1]).toMatchObject({ initiator: "limit" });
    expect(told[2]).toMatchObject({ code: 1006, clean: false, initiator: "limit" });
    expect(connection.state).toBe("closed");
  }, 30_000);

  // An adapter that holds the texts back hides the socket from the check of the SDK, and
  // makes it with the bound that `open` hands it (#484).
  it.each([
    ["its default bound", undefined],
    ["a bound of 64 KiB", bound],
  ])(
    "refuses the text past %s behind an adapter that delays them",
    async (_, maxBufferedBytes) => {
      const peer = await stalledPeer();
      const station = createStation({ offers: [offer21] });
      const connection = unwrap(
        await connectWebSocket(station, {
          url: `${peer.url}/ocpp`,
          identity: "CP1",
          client: delayed(globalClient(), 0),
          limits: { pingIntervalMs: 0, handshakeTimeoutMs: 200, maxBufferedBytes },
        } as Parameters<typeof connectWebSocket>[1]),
      );
      later(() => close(connection));
      let taken = 0;
      let refused: unknown;
      while (taken * size < most && refused === undefined) {
        const result = await send(
          connection.session as never,
          "NotifyPeriodicEventStream" as never,
          stream as never,
        );
        if (result.ok) taken += 1;
        else refused = result.error;
      }
      expect(taken * size).toBeGreaterThan(maxBufferedBytes ?? 4 * 1024 * 1024);
      expect(refused).toMatchObject({ kind: "transport", cause: { name: "NotTransmittedError" } });
    },
    30_000,
  );
});
