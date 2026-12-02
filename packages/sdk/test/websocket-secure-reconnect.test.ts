// A station that reconnects over TLS to a CSMS of this SDK, on real loopback
// sockets (#223, ADR 0012, ADR 0016, T101, T105): the CSMS drops the
// connection from its side, the station connects again at the same security
// profile, the listener authorizes the new connection, and the CALL in
// flight at the drop is never written again. Node and the ws adapters only.
import { X509Certificate } from "node:crypto";

import { afterEach, describe, expect, it } from "vite-plus/test";

import { call, onCall } from "../src/index.js";
import type { EndpointEvent, Middleware } from "../src/index.js";
import type { AuthorizeRequest } from "../src/transports/websocket/authorize.js";
import type { WebSocketSecurity } from "../src/transports/websocket/security.js";
import { closeAll, nextEvent } from "./websocket-loopback.js";
import { expectNoSecret, formsOf, pemLines } from "./secret-leaks.js";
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

// The two credentials of one station, which its providers rotate between
// (#223, scenario 2): two 1.6 AuthorizationKeys at profile 2, two client
// certificates of `ca` at profile 3, both with the CN of the station.
const KEYS = [KEY, "A1B2C3D4E5F60718293A4B5C6D7E8F9001122334"] as const;
const CLIENTS = [fixtures.client, fixtures.renewedClient] as const;
const FINGERPRINTS = CLIENTS.map(({ cert }) => new X509Certificate(cert).fingerprint256);

/**
 * At `profile`, a station whose providers give credential `order[n]` at their
 * call n, counting their calls, and which credential a request carries.
 */
function rotating(profile: 2 | 3, order: readonly (0 | 1)[]) {
  const calls = { password: 0, cert: 0, key: 0 };
  const nth = (count: number): 0 | 1 => {
    const index = order[count];
    if (index === undefined) throw new Error(`No credential for call ${count}`);
    return index;
  };
  const security: WebSocketSecurity =
    profile === 2
      ? {
          profile: 2,
          password: () => KEYS[nth(calls.password++)],
          tls: { ca: fixtures.ca },
        }
      : {
          profile: 3,
          tls: {
            ca: fixtures.ca,
            cert: () => CLIENTS[nth(calls.cert++)].cert,
            key: () => CLIENTS[nth(calls.key++)].key,
          },
        };
  const credentialOf = (request: AuthorizeRequest): number =>
    profile === 2
      ? KEYS.findIndex((key) => fromHex(key).join() === request.credentials?.password.join())
      : FINGERPRINTS.indexOf(request.peerCertificate?.fingerprint256 ?? "");
  return { security, calls, credentialOf };
}

/**
 * A CSMS at `profile` that knows both credentials but `refused`, and a
 * station rotating through `order`, connected with its first credential.
 */
async function rotatingRun(profile: 2 | 3, order: readonly (0 | 1)[], refused?: 0 | 1) {
  const { security, calls, credentialOf } = rotating(profile, order);
  const decide: Decide = (request) => {
    const credential = credentialOf(request);
    if (credential === -1 || credential === refused) return { ok: false };
    return profile === 2 ? { ok: true } : { ok: true, serialNumber: CLIENT_SERIAL };
  };
  const run = await connected({ profile, decide, security });
  return { ...run, calls, credentialOf };
}

/** The calls of each provider of the station at `profile`. */
const providerCalls = (profile: 2 | 3, calls: { password: number; cert: number; key: number }) =>
  profile === 2 ? { password: calls.password } : { cert: calls.cert, key: calls.key };
/** Each provider of the station at `profile` called `times`. */
const each = (profile: 2 | 3, times: number) =>
  profile === 2 ? { password: times } : { cert: times, key: times };

describe.each([2, 3] as const)(
  "a credential provider rotating at security profile %i",
  (profile) => {
    it("is asked once per attempt, and the listener authorizes each connection with the credential of its attempt", async () => {
      const { csms, station, connection, calls, credentialOf } = await rotatingRun(profile, [0, 1]);
      expect(csms.asked.map(credentialOf)).toStrictEqual([0]);
      expect(providerCalls(profile, calls)).toStrictEqual(each(profile, 1));

      const reopened = nextEvent(station, "connection-opened");
      csms.drop();
      await reopened;
      await until(() => connection.state === "connected");

      expect(csms.asked.map(credentialOf)).toStrictEqual([0, 1]);
      expect(providerCalls(profile, calls)).toStrictEqual(each(profile, 2));
      expect(await call(connection.session, "Heartbeat", {})).toMatchObject({ ok: true });
    });

    it("whose rotated credential the CSMS refuses, retries with the next one of the provider", async () => {
      // The CSMS does not know the second credential; the provider gives the
      // first again at the attempt after.
      const { csms, station, connection, told, calls, credentialOf } = await rotatingRun(
        profile,
        [0, 1, 0],
        1,
      );
      const lost = connection.connectionId;

      const reopened = nextEvent(station, "connection-opened");
      csms.drop();
      const { connectionId } = await reopened;
      await until(() => connection.state === "connected");

      expect(csms.asked.map(credentialOf)).toStrictEqual([0, 1, 0]);
      expect(providerCalls(profile, calls)).toStrictEqual(each(profile, 3));
      expect(csms.told.filter(({ type }) => type === "handshake-rejected")).toMatchObject([
        { failure: { kind: "auth-refused" }, identity: "AL1000" },
      ]);
      // The station: one scheduled reconnection per failed attempt, then the new connection.
      expect(
        told
          .filter(({ type }) => type === "reconnect-scheduled" || type === "connection-opened")
          .map((event) => [event.type, "attempt" in event ? event.attempt : connectionOf(event)]),
      ).toStrictEqual([
        ["connection-opened", lost],
        ["reconnect-scheduled", 1],
        ["reconnect-scheduled", 2],
        ["connection-opened", connectionId],
      ]);
      expect(await call(connection.session, "Heartbeat", {})).toMatchObject({ ok: true });
    });
  },
);

// Every secret of the rotation above (#223, scenario 4): each form of both
// keys, the Basic header of the station with each included, and the lines
// of both client private keys.
const ROTATED_SECRETS: readonly string[] = [
  ...KEYS.flatMap((key) => formsOf(key, fromHex(key), ["AL1000"])),
  ...CLIENTS.flatMap(({ key }) => pemLines(key)),
];

describe.each([2, 3] as const)("the events of a reconnection at security profile %i", (profile) => {
  it("carry no secret, through a refused re-authentication and a later accepted one", async () => {
    const { csms, station, connection, all } = await rotatingRun(profile, [0, 1, 0], 1);

    const reopened = nextEvent(station, "connection-opened");
    csms.drop();
    await reopened;
    await until(() => connection.state === "connected");
    expect(await call(connection.session, "Heartbeat", {})).toMatchObject({ ok: true });
    await until(() => csms.all.filter(({ type }) => type === "connection-closed").length === 1);

    // Each kind of event the scenario is about was told, and checked.
    const types = new Set([...all, ...csms.all].map(({ type }) => type));
    for (const type of [
      "connection-opened",
      "connection-closed",
      "reconnect-scheduled",
      "handshake-rejected",
      "session-opened",
      "session-ended",
      "frame",
    ] as const) {
      expect(types).toContain(type);
    }
    expect(expectNoSecret([...all, ...csms.all], ROTATED_SECRETS)).toBeGreaterThanOrEqual(60);
  });
});
