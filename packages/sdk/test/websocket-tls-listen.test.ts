// A listener over TLS (#26), stations of this SDK against listenWebSocket
// through the ws server adapter, on real loopback sockets: profile 2 (TLS and
// Basic) and profile 3 (client certificates). The HTTPS servers of the
// profile 3 tests request a client certificate without rejecting one that
// fails verification (`rejectUnauthorized: false`), so that the guard of the
// SDK, not the TLS layer, refuses it. TLS 1.2 or above is the host's option
// of `https.createServer`, whose `minVersion` defaults to TLSv1.2 on Node.
import { X509Certificate } from "node:crypto";
import { DEFAULT_MIN_VERSION } from "node:tls";

import { afterEach, describe, expect, it } from "vite-plus/test";

import WebSocket, { WebSocketServer } from "ws";

import { createCsms, createStation, onEvent } from "../src/index.js";
import type { EndpointEvent } from "../src/index.js";
import { wsClient } from "../src/transports/websocket/adapters/ws-client.js";
import { wsServerAdapter } from "../src/transports/websocket/adapters/ws-server.js";
import type {
  AuthorizeDecision,
  AuthorizeRequest,
  CertificateAuthorizeDecision,
} from "../src/transports/websocket/authorize.js";
import { close } from "../src/transports/websocket/close.js";
import { connectWebSocket } from "../src/transports/websocket/connect.js";
import { listenWebSocket } from "../src/transports/websocket/listen.js";
import type { WebSocketSecurity } from "../src/transports/websocket/security.js";
import { closeAll, later } from "./websocket-loopback.js";
import { fromHex, httpsLoopback, until } from "./websocket-security-fixtures.js";
import { serverTls } from "./websocket-secure-reconnect-fixtures.js";
import { offer16 } from "./session-peer.js";
import { CLIENT_SERIAL, tlsFixtures } from "./tls-fixtures.js";

afterEach(closeAll);

// A 1.6 AuthorizationKey, in hexadecimal.
const KEY = "0001020304050607FFFFFFFFFFFFFFFFFFFFFFFF";
const WRONG = "00000000000000000000000000000000000000FF";
const fixtures = tlsFixtures();

/** The serial number each station identity owns, as the application knows it. */
const serials: Readonly<Record<string, string>> = { AL1000: CLIENT_SERIAL, AL1001: "SN-0002-TEST" };

type Decide = (request: AuthorizeRequest) => AuthorizeDecision | CertificateAuthorizeDecision;
const passwordMatches: Decide = (request) =>
  request.credentials?.password.join() === fromHex(KEY).join() ? { ok: true } : { ok: false };
/** Accepts with the serial number of the identity: the SDK compares it with the CN. */
const serialOfIdentity: Decide = (request) => ({
  ok: true,
  serialNumber: serials[request.identity] ?? "",
});
const anyone: Decide = () => ({ ok: true });

/** Everything a run told or failed with, for the secrets test. */
interface Seen {
  readonly told: EndpointEvent[];
  readonly asked: AuthorizeRequest[];
  readonly failures: unknown[];
}
const seen = (): Seen => ({ told: [], asked: [], failures: [] });

/** A CSMS listening over HTTPS on the loopback at `profile`. */
async function csmsOverTls(profile: 2 | 3, decide: Decide, record: Seen = seen()) {
  const { https, url } = await httpsLoopback(serverTls(profile, fixtures));
  const csms = createCsms({ offers: [offer16] });
  onEvent(csms, "handshake-rejected", (event) => void record.told.push(event));
  onEvent(csms, "connection-opened", (event) => void record.told.push(event));
  const listener = listenWebSocket(csms, {
    server: wsServerAdapter(WebSocketServer, https),
    limits: { pingIntervalMs: 0 },
    security: { profile },
    authorize: (request) => {
      record.asked.push(request);
      return decide(request) as CertificateAuthorizeDecision;
    },
  });
  later(() => close(listener));
  return { url: `${url}/ocpp`, ...record };
}

async function station(
  csms: { readonly url: string; readonly failures: unknown[] },
  security: WebSocketSecurity,
  identity = "AL1000",
) {
  const result = await connectWebSocket(createStation({ offers: [offer16] }), {
    url: csms.url,
    identity,
    client: wsClient(WebSocket),
    limits: { pingIntervalMs: 0 },
    security,
  });
  if (result.ok) later(() => close(result.value));
  else csms.failures.push(result.error);
  return result;
}

const profile2 = (password = KEY): WebSocketSecurity => ({
  profile: 2,
  password,
  tls: { ca: fixtures.ca },
});
const profile3 = (client = fixtures.client): WebSocketSecurity => ({
  profile: 3,
  tls: { ca: fixtures.ca, cert: client.cert, key: () => client.key },
});

// The runs of the tests below, which the secrets test runs again on its own.
const runs = {
  async profile2Accepted(record?: Seen) {
    const csms = await csmsOverTls(2, passwordMatches, record);
    const result = await station(csms, profile2());
    await until(() => csms.told.length > 0);
    return { csms, result };
  },
  async profile2WrongPassword(record?: Seen) {
    const csms = await csmsOverTls(2, passwordMatches, record);
    const result = await station(csms, profile2(WRONG));
    await until(() => csms.told.length > 0);
    return { csms, result };
  },
  async profile3Accepted(record?: Seen) {
    const csms = await csmsOverTls(3, serialOfIdentity, record);
    const result = await station(csms, profile3());
    await until(() => csms.told.length > 0);
    return { csms, result };
  },
  async profile3WithoutCertificate(record?: Seen) {
    const csms = await csmsOverTls(3, anyone, record);
    const result = await station(csms, profile2());
    await until(() => csms.told.length > 0);
    return { csms, result };
  },
  async profile3OtherCa(record?: Seen) {
    const csms = await csmsOverTls(3, anyone, record);
    const result = await station(csms, profile3(fixtures.clientOfOtherCa));
    await until(() => csms.told.length > 0);
    return { csms, result };
  },
  async profile3Expired(record?: Seen) {
    const csms = await csmsOverTls(3, anyone, record);
    const result = await station(csms, profile3(fixtures.expiredClient));
    await until(() => csms.told.length > 0);
    return { csms, result };
  },
  async profile3OtherStation(record?: Seen) {
    const csms = await csmsOverTls(3, serialOfIdentity, record);
    const result = await station(csms, profile3(), "AL1001");
    await until(() => csms.told.length > 0);
    return { csms, result };
  },
};

describe("a profile 2 listener over TLS", () => {
  it("accepts a station with the password of its identity, secure", async () => {
    const { csms, result } = await runs.profile2Accepted();
    expect(result.ok).toBe(true);
    expect(csms.told.map(({ type }) => type)).toStrictEqual(["connection-opened"]);
    expect(csms.asked).toMatchObject([{ identity: "AL1000", secure: true }]);
    expect(csms.asked[0]).not.toHaveProperty("peerCertificate");
  });

  it("refuses a wrong password with 401", async () => {
    const { csms, result } = await runs.profile2WrongPassword();
    expect(result).toStrictEqual({ ok: false, error: { kind: "http-status", status: 401 } });
    expect(csms.told).toMatchObject([
      { type: "handshake-rejected", failure: { kind: "auth-refused" }, identity: "AL1000" },
    ]);
    expect(csms.told).toHaveLength(1);
  });

  it("relies on the host for TLS 1.2 or above: Node's default minimum", () => {
    expect(DEFAULT_MIN_VERSION).toBe("TLSv1.2");
  });
});

describe("a profile 3 listener over TLS", () => {
  it("accepts a client certificate the TLS layer verified, and tells authorize of it", async () => {
    const { csms, result } = await runs.profile3Accepted();
    expect(result.ok).toBe(true);
    expect(csms.told.map(({ type }) => type)).toStrictEqual(["connection-opened"]);
    expect(csms.asked).toHaveLength(1);
    const certificate = csms.asked[0]?.peerCertificate;
    expect(certificate).toMatchObject({
      subjectCN: CLIENT_SERIAL,
      issuerCN: "ocpp-ts test ca",
      subjectAltNames: [],
      verified: true,
    });
    expect(certificate?.fingerprint256).toMatch(/^([0-9A-F]{2}:){31}[0-9A-F]{2}$/);
    expect(certificate?.serialNumber).toMatch(/^0*\d+$/);
    expect(Date.parse(certificate?.validTo ?? "")).toBeGreaterThan(Date.now());
    expect(Object.isFrozen(certificate)).toBe(true);
  });

  it("has an expired certificate of the trusted CA with the accepted one's subject", () => {
    const ca = new X509Certificate(fixtures.ca);
    const expired = new X509Certificate(fixtures.expiredClient.cert);
    expect(expired.checkIssued(ca)).toBe(true);
    expect(expired.verify(ca.publicKey)).toBe(true);
    expect(expired.subject).toBe(new X509Certificate(fixtures.client.cert).subject);
    expect(Date.parse(expired.validTo)).toBeLessThan(Date.now());
  });

  it.each<readonly [string, keyof typeof runs]>([
    ["no client certificate", "profile3WithoutCertificate"],
    ["a client certificate of another CA", "profile3OtherCa"],
    ["an expired client certificate of the trusted CA", "profile3Expired"],
  ])("drops a station with %s, before authorize and any session", async (_case, run) => {
    const { csms, result } = await runs[run]();
    expect(result).toStrictEqual({ ok: false, error: { kind: "network", reason: "reset" } });
    expect(csms.told).toMatchObject([
      { type: "handshake-rejected", failure: { kind: "tls", reason: "certificate" } },
    ]);
    // Dropped before the identity is read: none is told.
    expect(csms.told[0]).not.toHaveProperty("identity");
    expect(csms.told).toHaveLength(1);
    expect(csms.asked).toStrictEqual([]);
  });

  it("drops a valid certificate of another station, whose CN is not the serial number authorize gives", async () => {
    const { csms, result } = await runs.profile3OtherStation();
    expect(result).toStrictEqual({ ok: false, error: { kind: "network", reason: "reset" } });
    expect(csms.asked).toMatchObject([
      { identity: "AL1001", peerCertificate: { subjectCN: CLIENT_SERIAL, verified: true } },
    ]);
    expect(csms.told).toMatchObject([
      {
        type: "handshake-rejected",
        failure: { kind: "tls", reason: "identity-mismatch" },
        identity: "AL1001",
      },
    ]);
    expect(csms.told).toHaveLength(1);
    expect(JSON.stringify(csms.told)).not.toContain(CLIENT_SERIAL);
  });
});

describe("the runs of a listener over TLS", () => {
  it("tell no key, certificate or password", async () => {
    const record = seen();
    for (const run of Object.values(runs)) await run(record);
    expect(record.told.filter(({ type }) => type === "handshake-rejected")).toHaveLength(5);
    expect(record.asked.length).toBeGreaterThanOrEqual(4);
    expect(record.failures).toHaveLength(5);
    const certificates = record.asked.map(({ peerCertificate }) => peerCertificate);
    const body = (pem: string): string => pem.split("\n").slice(1, -2).join("");
    const pems = [
      fixtures.client,
      fixtures.clientOfOtherCa,
      fixtures.expiredClient,
      fixtures.server,
    ].flatMap(({ cert, key }) => [cert, key]);
    const secrets = [...pems.map(body), body(fixtures.ca)];
    for (const text of [
      JSON.stringify([record.told, certificates, record.failures]),
      String([...record.told, ...certificates, ...record.failures]),
    ]) {
      for (const secret of secrets) {
        expect(secret.length).toBeGreaterThan(100);
        expect(text).not.toContain(secret.slice(0, 64));
      }
      for (const password of [KEY, KEY.toLowerCase(), WRONG, fromHex(KEY).join()]) {
        expect(text).not.toContain(password);
      }
      expect(text).not.toMatch(/BEGIN|PRIVATE|unable to|UNABLE_TO/);
    }
  });
});
