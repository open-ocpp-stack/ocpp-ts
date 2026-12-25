// A raw exchange beside the messages of a nominal session, over real sockets on the
// loopback (#427, ADR 0023): claiming the raw reply changes nothing to an ordinary CALL.
import { afterEach, expect, it } from "vite-plus/test";

import WebSocket from "ws";

import { call, createCsms, createStation, onCall, onEvent } from "../src/index.js";
import { claimFrames, sendRaw } from "../src/rpc/testing.js";
import type { Middleware } from "../src/index.js";
import type { ReceivedFrame } from "../src/rpc/testing.js";
import { wsClient } from "../src/transports/websocket/adapters/ws-client.js";
import { close } from "../src/transports/websocket/close.js";
import { connectWebSocket } from "../src/transports/websocket/connect.js";
import { listenWebSocket } from "../src/transports/websocket/listen.js";
import { offer16, offer201, offer21, untyped, unwrap } from "./session-peer.js";
import { closeAll, later, loopback, until } from "./websocket-loopback.js";

afterEach(closeAll);

const actions = {
  station: ["Heartbeat", { currentTime: "2026-01-01T00:00:00.000Z" }],
  csms: ["ClearCache", { status: "Accepted" }],
} as const;

it.each(
  [offer16, offer201, offer21].flatMap((offer) =>
    (["station", "csms"] as const).map((role) => [offer.version, role, offer] as const),
  ),
)("on %s, a %s claims a raw reply and keeps its CALLs", async (_, role, offer) => {
  const stations = createStation({ offers: [offer] });
  // The listener gives no handle on its sessions: that of the CSMS is in a context.
  let csms: unknown;
  const bind: Middleware = (context, next) => {
    csms = context.session;
    return next();
  };
  const csmses = createCsms({ offers: [offer], middleware: [bind] });
  const { server, url } = await loopback();
  const limits = { pingIntervalMs: 0 };
  const listener = listenWebSocket(csmses, { server, limits });
  later(() => close(listener));
  const connection = unwrap(
    await connectWebSocket(stations, {
      url: `${url}/ocpp`,
      identity: "CP1",
      client: wsClient(WebSocket),
      limits,
    }),
  );
  later(() => close(connection));
  await untyped(call, connection.session, "Heartbeat", {});
  const sessions = { station: connection.session, csms };
  const session = sessions[role];
  const [action, response] = actions[role];
  const requests: unknown[] = [];
  untyped(onCall, sessions[role === "station" ? "csms" : "station"], action, (request: unknown) => {
    requests.push(request);
    return response;
  });
  const told: string[] = [];
  const endpoint = role === "station" ? stations : csmses;
  for (const type of ["raw-frame", "late-response", "refused-frame"] as const) {
    onEvent(endpoint, type, () => void told.push(type));
  }

  const seen: ReceivedFrame[] = [];
  const release = untyped(claimFrames, session, (frame: ReceivedFrame) => {
    seen.push(frame);
    return frame.decoded.ok && frame.decoded.frame[1] === "raw";
  }) as () => void;
  const [before, raw, after] = await Promise.all([
    untyped(call, session, action, {}),
    untyped(sendRaw, session, `[2,"raw","${action}",{}]`),
    untyped(call, session, action, {}),
  ]);
  await until(() => seen.length === 3);
  expect([before, after]).toEqual([
    { ok: true, value: response },
    { ok: true, value: response },
  ]);
  expect(raw).toEqual({ ok: true, value: { taken: true } });
  const reply = seen.find(({ raw: text }) => text.startsWith('[3,"raw"'));
  expect(reply?.decoded).toMatchObject({ ok: true, frame: [3, "raw", response] });
  expect(requests).toEqual([{}, {}, {}]);
  expect(told).toEqual(["raw-frame", "raw-frame"]);

  release();
  await expect(untyped(call, session, action, {})).resolves.toEqual({ ok: true, value: response });
  expect(seen).toHaveLength(3);
});
