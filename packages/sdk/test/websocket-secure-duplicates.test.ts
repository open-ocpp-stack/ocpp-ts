// A second connection of an identity, and a shutdown in the middle of an
// authentication or of a reconnection (#223, scenarios 3 and 6). Over TLS
// on real loopback sockets where the security profile is the point (Node
// and the ws adapters only), over a fake client on virtual time otherwise.
import { X509Certificate } from "node:crypto";

import { afterEach, describe, expect, it } from "vite-plus/test";

import { call, onCall } from "../src/index.js";
import type { EndpointEvent } from "../src/index.js";
import type { AuthorizeRequest } from "../src/transports/websocket/authorize.js";
import { close } from "../src/transports/websocket/close.js";
import type { WebSocketSecurity } from "../src/transports/websocket/security.js";
import { turn } from "./call-result-error-peer.js";
import { unwrap } from "./session-peer.js";
import { tlsFixtures } from "./tls-fixtures.js";
import { connectedConnector } from "./websocket-fake-client.js";
import { closeAll, nextEvent } from "./websocket-loopback.js";
import type { Decide, SecuredProfile } from "./websocket-secure-reconnect-fixtures.js";
import {
  ofConnection,
  opened,
  secureCsms,
  secureStation,
  securedProfiles,
  serverTls,
} from "./websocket-secure-reconnect-fixtures.js";
import { until } from "./websocket-security-fixtures.js";

afterEach(closeAll);

const fixtures = tlsFixtures();
const at = "2026-01-01T00:00:00Z";
const [profile2, profile3] = securedProfiles(fixtures);
if (profile2 === undefined || profile3 === undefined) throw new Error("No profiles");

/**
 * A decision the test gives later: `decide` holds every request until
 * `release`, and `answers` keeps each promise it returned.
 */
function held(decide: Decide) {
  let release = (): void => {};
  const gate = new Promise<void>((resolve) => (release = resolve));
  const answers: Promise<unknown>[] = [];
  return {
    decide: (request: AuthorizeRequest) => {
      const answer = gate.then(() => decide(request));
      answers.push(answer);
      return answer;
    },
    release,
    answers,
  };
}

/** The ends of a connection, in a stream of events: each must come once. */
const ends = (told: readonly EndpointEvent[], connectionId: string | undefined) =>
  ofConnection(told, connectionId).filter(
    (type) => type === "session-ended" || type === "connection-closed",
  );

/** The fingerprint of the renewed certificate, which `authorize` refuses at profile 3. */
const RENEWED = new X509Certificate(fixtures.renewedClient.cert).fingerprint256;

/**
 * At each profile, a duplicate of AL1000 whose authentication `authorize`
 * refuses, with 401: at 2 a wrong password; at 3 a certificate signed by
 * the same CA, which TLS lets through, refused by its fingerprint. Both
 * reach `authorize` with their identity, so the duplicate is weighed only
 * once it is authorized. (A certificate of another CA is dropped by TLS
 * before any identity: `websocket-tls-listen.test.ts`.)
 */
interface Refused {
  readonly security: WebSocketSecurity;
  /** What `authorize` decides from the second handshake on. */
  readonly decide: Decide;
}
const invalid: Record<2 | 3, Refused> = {
  2: {
    security: {
      profile: 2,
      password: () => "A1B2C3D4E5F60718293A4B5C6D7E8F9001122334",
      tls: { ca: fixtures.ca },
    },
    decide: profile2.decide,
  },
  3: {
    security: renewed(profile3),
    decide: (request) =>
      request.peerCertificate?.fingerprint256 === RENEWED
        ? { ok: false }
        : profile3.decide(request),
  },
};

/**
 * A CSMS at `profile` that answers Heartbeat, whose `authorize` asks `decide`
 * from the second handshake on, and station A connected to it with no
 * reconnection.
 */
async function firstConnected({ profile, decide, security }: SecuredProfile, next: Decide) {
  let handshakes = 0;
  const csms = await secureCsms({
    profile,
    tls: serverTls(profile, fixtures),
    decide: (request) => (++handshakes === 1 ? decide(request) : next(request)),
    onConnection: ({ session }) => void onCall(session, "Heartbeat", () => ({ currentTime: at })),
  });
  const a = await secureStation(csms.url, security, { reconnect: false });
  const connection = unwrap(a.result);
  await until(() => csms.told.some(({ type }) => type === "session-opened"));
  return { csms, a, connection };
}

describe.each([profile2, profile3])(
  "a duplicate of AL1000 at security profile $profile",
  (profile) => {
    it("is refused when authorize refuses its authentication, and leaves the first connected", async () => {
      const refused = invalid[profile.profile];
      const { csms, a, connection } = await firstConnected(profile, refused.decide);
      const [first] = opened(csms.told);

      const b = await secureStation(csms.url, refused.security, { reconnect: false });
      expect(b.result).toMatchObject({ ok: false, error: { kind: "http-status", status: 401 } });

      await until(() => csms.told.some(({ type }) => type === "handshake-rejected"));
      const rejected = csms.told.filter(({ type }) => type === "handshake-rejected");
      expect(rejected).toHaveLength(1);
      expect(rejected[0]).toMatchObject({ identity: "AL1000", failure: { kind: "auth-refused" } });
      // authorize was asked once for the duplicate, which it knew as AL1000.
      expect(csms.asked).toHaveLength(2);
      expect(csms.asked[1]).toMatchObject({ identity: "AL1000" });
      expect(opened(csms.told)).toStrictEqual([first]);

      // A is still connected: a CALL over it succeeds, and nothing ended.
      expect(await call(connection.session, "Heartbeat", {})).toMatchObject({
        ok: true,
        value: { currentTime: at },
      });
      expect(connection.state).toBe("connected");
      expect(ofConnection(csms.told, first)).toStrictEqual(["connection-opened", "session-opened"]);
      expect(ofConnection(a.told, connection.connectionId)).toStrictEqual([
        "connection-opened",
        "session-opened",
      ]);
    });

    it("replaces the first only once its authorize allowed it", async () => {
      const hold = held(profile.decide);
      const { csms, a, connection } = await firstConnected(profile, hold.decide);
      const [first] = opened(csms.told);
      const lost = connection.connectionId;

      const connecting = secureStation(csms.url, renewed(profile), { reconnect: false });
      await until(() => csms.asked.length === 2);

      // While authorize has not answered, A is untouched and calls through.
      expect(await call(connection.session, "Heartbeat", {})).toMatchObject({ ok: true });
      expect(connection.state).toBe("connected");
      expect(opened(csms.told)).toStrictEqual([first]);
      expect(ends(csms.told, first)).toStrictEqual([]);
      expect(ends(a.told, lost)).toStrictEqual([]);

      const replaced = nextEvent(a.station, "connection-closed");
      hold.release();
      const b = await connecting;
      const second = unwrap(b.result);
      expect(await replaced).toMatchObject({ connectionId: lost, code: 1000 });
      expect(await call(second.session, "Heartbeat", {})).toMatchObject({ ok: true });

      // Per connection, on both sides: A ends once, B opens.
      const [, opening] = opened(csms.told);
      await until(() => ends(csms.told, first).length === 2);
      expect(ofConnection(csms.told, first)).toStrictEqual([
        "connection-opened",
        "session-opened",
        "session-ended",
        "connection-closed",
      ]);
      expect(ofConnection(csms.told, opening)).toStrictEqual([
        "connection-opened",
        "session-opened",
      ]);
      expect(ofConnection(a.told, lost)).toStrictEqual([
        "connection-opened",
        "session-opened",
        "session-ended",
        "connection-closed",
      ]);
      expect(ofConnection(b.told, second.connectionId)).toStrictEqual([
        "connection-opened",
        "session-opened",
      ]);
      expect(csms.told.some(({ type }) => type === "handshake-rejected")).toBe(false);
      expect(a.told.some(({ type }) => type === "reconnect-scheduled")).toBe(false);
    });
  },
);

/** The security of a valid duplicate: the same key at 2, the renewed certificate at 3. */
function renewed({ profile, security }: SecuredProfile): WebSocketSecurity {
  if (profile === 2) return security;
  return {
    profile: 3,
    tls: {
      ca: fixtures.ca,
      cert: fixtures.renewedClient.cert,
      key: () => fixtures.renewedClient.key,
    },
  };
}

describe("a listener closed while a reconnecting station is authorized again", () => {
  // The guards that ignore an authorize answer arriving after the abort
  // (`handshake.done` in listen.ts) are not observable from outside.
  it("aborts the pending authentication once, and the station schedules attempt 2 and stops", async () => {
    const hold = held(profile2.decide);
    let handshakes = 0;
    const csms = await secureCsms({
      profile: 2,
      tls: serverTls(2, fixtures),
      decide: (request) => (++handshakes === 1 ? profile2.decide(request) : hold.decide(request)),
    });
    // The first reconnection at once, the next after an hour that close cancels.
    const backoff = (attempt: number) => (attempt === 1 ? 0 : 3_600_000);
    const station = await secureStation(csms.url, profile2.security, { backoff });
    const connection = unwrap(station.result);
    await until(() => csms.told.some(({ type }) => type === "session-opened"));
    const lost = connection.connectionId;
    const [first] = opened(csms.told);

    csms.drop();
    await until(() => csms.asked.length === 2);
    // The session of the lost connection ended: a CALL over it fails.
    expect(await call(connection.session, "Heartbeat", {})).toMatchObject({ ok: false });

    const again = nextEvent(station.station, "reconnect-scheduled", ({ attempt }) => attempt === 2);
    await close(csms.listener);
    expect(csms.listener.state).toBe("closed");
    await again;
    expect(connection.state).toBe("reconnect-wait");

    // Each answer settled, then a turn: the listener's handling of it, made
    // of promise reactions alone, has run before anything is asserted.
    hold.release();
    expect(hold.answers).toHaveLength(1);
    await Promise.all(hold.answers);
    await turn();
    await close(connection);
    expect(connection.state).toBe("closed");

    const rejected = csms.told.filter(({ type }) => type === "handshake-rejected");
    expect(rejected).toHaveLength(1);
    expect(rejected[0]).toMatchObject({ identity: "AL1000", failure: { kind: "aborted" } });
    expect(opened(csms.told)).toStrictEqual([first]);
    expect(ends(csms.told, first)).toStrictEqual(["session-ended", "connection-closed"]);
    expect(opened(station.told)).toStrictEqual([lost]);
    expect(ends(station.told, lost)).toStrictEqual(["session-ended", "connection-closed"]);
    expect(
      station.told.flatMap((event) =>
        event.type === "reconnect-scheduled" ? [event.attempt] : [],
      ),
    ).toStrictEqual([1, 2]);
  });
});

describe("a connector closed in the middle of a reconnection", () => {
  it.each([
    ["while it waits", 0],
    ["while it makes an attempt", 1000],
  ])("%s, settles every call and tells each end once", async (_, waited) => {
    const {
      time,
      told,
      opened: handshakes,
      flush,
      connection,
      socket,
    } = await connectedConnector();
    const lost = connection.connectionId;
    const inFlight = call(connection.session, "Heartbeat", {});
    socket.ends(1006, false);
    await flush();
    await time.advance(waited);
    expect(connection.state).toBe(waited === 0 ? "reconnect-wait" : "connecting");
    const during = call(connection.session, "Heartbeat", {});

    await close(connection);
    expect(await inFlight).toMatchObject({
      ok: false,
      error: { kind: "outcome-unknown", reason: "closed" },
    });
    expect(await during).toMatchObject({ ok: false });
    expect(ends(told, lost)).toStrictEqual(["session-ended", "connection-closed"]);

    // Nothing more, however long the time runs.
    const count = told.length;
    await time.advance(3_600_000);
    expect(told).toHaveLength(count);
    expect(handshakes).toHaveLength(waited === 0 ? 1 : 2);
    expect(time.pending).toBe(0);
  });
});
