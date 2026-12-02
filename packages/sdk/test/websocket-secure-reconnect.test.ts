// A station that reconnects over TLS to a CSMS of this SDK, on real loopback
// sockets (#223, ADR 0012, ADR 0016, T101, T105): the CSMS drops the
// connection from its side, the station connects again at the same security
// profile, the listener authorizes the new connection, and the CALL in
// flight at the drop is never written again. Node and the ws adapters only.
import { afterEach, describe, expect, it } from "vite-plus/test";

import { call, onCall } from "../src/index.js";
import type { EndpointEvent, Middleware } from "../src/index.js";
import type { WebSocketSecurity } from "../src/transports/websocket/security.js";
import { closeAll, nextEvent } from "./websocket-loopback.js";
import { fromHex, until } from "./websocket-security-fixtures.js";
import type { Decide } from "./websocket-secure-reconnect-fixtures.js";
import {
  connectionOf,
  reconnectingStation,
  secureCsms,
  serverTls,
} from "./websocket-secure-reconnect-fixtures.js";
import { CLIENT_SERIAL, tlsFixtures } from "./tls-fixtures.js";

afterEach(closeAll);

// A 1.6 AuthorizationKey, in hexadecimal.
const KEY = "0001020304050607FFFFFFFFFFFFFFFFFFFFFFFF";
const fixtures = tlsFixtures();
const at = "2026-01-01T00:00:00Z";

const passwordMatches: Decide = (request) =>
  request.credentials?.password.join() === fromHex(KEY).join() ? { ok: true } : { ok: false };
const serialOfStation: Decide = () => ({ ok: true, serialNumber: CLIENT_SERIAL });

interface Profile {
  readonly profile: 2 | 3;
  readonly decide: Decide;
  readonly security: WebSocketSecurity;
}
const profiles: readonly Profile[] = [
  {
    profile: 2,
    decide: passwordMatches,
    security: { profile: 2, password: () => KEY, tls: { ca: fixtures.ca } },
  },
  {
    profile: 3,
    decide: serialOfStation,
    security: {
      profile: 3,
      tls: { ca: fixtures.ca, cert: fixtures.client.cert, key: () => fixtures.client.key },
    },
  },
];

/** The types of the events of `told` on connection `connectionId`, in order. */
const ofConnection = (told: readonly EndpointEvent[], connectionId: string | undefined) =>
  told.filter((event) => connectionOf(event) === connectionId).map(({ type }) => type);

/** The connection ids `told` opened, in order. */
const opened = (told: readonly EndpointEvent[]) =>
  told.filter(({ type }) => type === "connection-opened").map(connectionOf);

/** A CSMS at `profile`, which answers Heartbeat, and a station connected to it. */
async function connected({ profile, decide, security }: Profile, middleware?: Middleware) {
  const csms = await secureCsms({
    profile,
    tls: serverTls(profile, fixtures),
    decide,
    ...(middleware !== undefined && { middleware: [middleware] }),
    onConnection: ({ session }) => void onCall(session, "Heartbeat", () => ({ currentTime: at })),
  });
  const station = await reconnectingStation(csms.url, security);
  await until(() => csms.told.some(({ type }) => type === "session-opened"));
  return { csms, ...station };
}

describe.each(profiles)("a station reconnecting at security profile $profile", (profile) => {
  it("connects again once the CSMS dropped it, authorized again, and calls over the new connection", async () => {
    const { csms, station, connection, told } = await connected(profile);
    const lost = connection.connectionId;

    const reopened = nextEvent(station, "connection-opened");
    csms.drop();
    const { connectionId } = await reopened;
    // The connector takes the connection once its attempt resolved, after the event.
    await until(() => connection.state === "connected");
    expect(connection.connectionId).toBe(connectionId);
    expect(connectionId).not.toBe(lost);

    expect(await call(connection.session, "Heartbeat", {})).toMatchObject({
      ok: true,
      value: { currentTime: at },
    });

    // The listener authorized each connection, over TLS.
    expect(csms.asked).toHaveLength(2);
    expect(csms.asked).toMatchObject([
      { identity: "AL1000", secure: true },
      { identity: "AL1000", secure: true },
    ]);
    for (const request of csms.asked) {
      if (profile.profile === 3) {
        expect(request.peerCertificate).toMatchObject({ subjectCN: CLIENT_SERIAL, verified: true });
      } else expect(request).not.toHaveProperty("peerCertificate");
    }

    // The station: the lost connection ends on the network, then one
    // reconnection is scheduled, then the new connection opens.
    expect(
      told
        .filter(({ type }) => type !== "session-opened" && type !== "session-ended")
        .map((event) => [event.type, connectionOf(event)]),
    ).toStrictEqual([
      ["connection-opened", lost],
      ["connection-closed", lost],
      ["reconnect-scheduled", undefined],
      ["connection-opened", connectionId],
    ]);
    expect(told.find(({ type }) => type === "connection-closed")).toMatchObject({
      initiator: "network",
      clean: false,
    });
    expect(told.find(({ type }) => type === "reconnect-scheduled")).toMatchObject({
      attempt: 1,
      delay: 0,
      identity: "AL1000",
    });
    expect(ofConnection(told, lost)).toStrictEqual([
      "connection-opened",
      "session-opened",
      "session-ended",
      "connection-closed",
    ]);
    expect(ofConnection(told, connectionId)).toStrictEqual(["connection-opened", "session-opened"]);

    // The CSMS, per connection: the first ends, the second stays open.
    const [first, second] = opened(csms.told);
    expect(opened(csms.told)).toHaveLength(2);
    await until(() => ofConnection(csms.told, first).includes("connection-closed"));
    expect(ofConnection(csms.told, first)).toStrictEqual([
      "connection-opened",
      "session-opened",
      "session-ended",
      "connection-closed",
    ]);
    expect(ofConnection(csms.told, second)).toStrictEqual(["connection-opened", "session-opened"]);
    expect(csms.told.some(({ type }) => type === "handshake-rejected")).toBe(false);
  });
});

describe.each(profiles)("a CALL in flight at a drop, at security profile $profile", (profile) => {
  it("settles as a failure, and the CSMS receives its message id once over both connections", async () => {
    // The CSMS never answers the CALLs of its first session.
    let held: unknown;
    const hold: Middleware = (context, proceed) => {
      held ??= context.session;
      return context.session === held ? new Promise(() => {}) : proceed();
    };
    const { csms, station, connection } = await connected(profile, hold);
    const lost = connection.session;

    const inFlight = call(lost, "Heartbeat", {});
    await until(() => csms.frames.length === 1);
    const messageIdOf = (frame: string): unknown => (JSON.parse(frame) as unknown[])[1];
    const lostCall = messageIdOf(csms.frames[0] ?? "");

    const reopened = nextEvent(station, "connection-opened");
    csms.drop();
    expect(await inFlight).toMatchObject({
      ok: false,
      error: { kind: "outcome-unknown", reason: "closed" },
    });
    await reopened;
    await until(() => connection.state === "connected");
    expect(connection.session).not.toBe(lost);

    expect(await call(connection.session, "Heartbeat", {})).toMatchObject({ ok: true });
    expect(csms.frames).toHaveLength(2);
    expect(csms.frames.map(messageIdOf).filter((id) => id === lostCall)).toHaveLength(1);
    expect(messageIdOf(csms.frames[1] ?? "")).not.toBe(lostCall);
  });
});
