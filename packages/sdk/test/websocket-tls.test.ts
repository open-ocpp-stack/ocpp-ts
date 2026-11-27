// TLS of a station connection (#26), over real loopback sockets: the trust
// anchors and the client certificate of profiles 2 and 3 reach the server,
// and a TLS failure is a `tls` HandshakeFailure that carries nothing of the
// runtime or of the material.
import { createServer } from "node:https";
import type { ServerOptions } from "node:https";
import type { AddressInfo } from "node:net";
import type { TLSSocket } from "node:tls";

import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import WebSocket, { WebSocketServer } from "ws";

import { createStation } from "../src/index.js";
import {
  globalClient,
  globalTakesTls,
} from "../src/transports/websocket/adapters/global-client.js";
import { tlsFailureOf, wsClient } from "../src/transports/websocket/adapters/ws-client.js";
import { close } from "../src/transports/websocket/close.js";
import { connectWebSocket } from "../src/transports/websocket/connect.js";
import type { WebSocketSecurity } from "../src/transports/websocket/security.js";
import { closeAll, later } from "./websocket-loopback.js";
import { offer16 } from "./session-peer.js";
import { CLIENT_SERIAL, tlsFixtures } from "./tls-fixtures.js";

afterEach(closeAll);

const KEY = "0001020304050607FFFFFFFFFFFFFFFFFFFFFFFF";
const fixtures = tlsFixtures();

/** A `ws` server over HTTPS on the loopback, which records the CN of each client certificate. */
async function secureLoopback(options: ServerOptions) {
  const https = createServer(options);
  const server = new WebSocketServer({ server: https, handleProtocols: () => "ocpp1.6" });
  const peers: unknown[] = [];
  server.on("connection", (_socket, request) => {
    const { subject } = (request.socket as TLSSocket).getPeerCertificate();
    peers.push(subject?.CN);
  });
  await new Promise<void>((resolve) => https.listen(0, "127.0.0.1", resolve));
  later(
    () =>
      new Promise<void>((resolve) => {
        https.closeAllConnections();
        server.close();
        https.close(() => resolve());
      }),
  );
  const { port } = https.address() as AddressInfo;
  return { url: `wss://127.0.0.1:${port}`, peers };
}

/** The options each `ws` WebSocket of the adapter was given. */
const given: Record<string, unknown>[] = [];
class SpyWebSocket extends WebSocket {
  constructor(address: string, protocols: string[], options: Record<string, unknown>) {
    given.push(options);
    super(address, protocols, options);
  }
}
afterEach(() => void given.splice(0));
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

async function connect(url: string, security: WebSocketSecurity) {
  const result = await connectWebSocket(createStation({ offers: [offer16] }), {
    url,
    identity: "AL1000",
    client: wsClient(SpyWebSocket),
    security,
  });
  if (result.ok) later(() => close(result.value));
  return result;
}

const profile2 = (tls: Extract<WebSocketSecurity, { profile: 2 }>["tls"]): WebSocketSecurity => ({
  profile: 2,
  password: KEY,
  ...(tls === undefined ? {} : { tls }),
});
const profile3: WebSocketSecurity = {
  profile: 3,
  tls: { ca: fixtures.ca, cert: fixtures.client.cert, key: () => fixtures.client.key },
};

describe("a station over TLS with wsClient", () => {
  it("declares the TLS capability", () => {
    expect(wsClient(WebSocket).capabilities).toStrictEqual({ headers: true, tls: true });
  });

  it("trusts the CA it is given at profile 2, and pins TLS 1.2 or above", async () => {
    const { url } = await secureLoopback(fixtures.server);
    const result = await connect(url, profile2({ ca: fixtures.ca }));
    expect(result.ok).toBe(true);
    expect(given).toMatchObject([
      { ca: fixtures.ca, minVersion: "TLSv1.2", rejectUnauthorized: true },
    ]);
  });

  it("verifies the server certificate even when NODE_TLS_REJECT_UNAUTHORIZED is 0", async () => {
    vi.stubEnv("NODE_TLS_REJECT_UNAUTHORIZED", "0");
    const { url, peers } = await secureLoopback(fixtures.server);
    const result = await connect(url, profile2(undefined));
    expect(result).toStrictEqual({ ok: false, error: { kind: "tls", reason: "certificate" } });
    expect(peers).toStrictEqual([]);
  });

  it("checks the servername it is given instead of the URL's host", async () => {
    const { url } = await secureLoopback(fixtures.serverOfOtherName);
    const result = await connect(url, profile2({ ca: fixtures.ca, servername: "csms.invalid" }));
    expect(result.ok).toBe(true);
    expect(given).toMatchObject([{ servername: "csms.invalid" }]);
  });

  it("presents its client certificate at profile 3", async () => {
    const { url, peers } = await secureLoopback({
      ...fixtures.server,
      ca: fixtures.ca,
      requestCert: true,
      rejectUnauthorized: true,
    });
    const result = await connect(url, profile3);
    expect(result.ok).toBe(true);
    expect(peers).toStrictEqual([CLIENT_SERIAL]);
    expect(given[0]).not.toHaveProperty("headers");
  });

  it.each<readonly [string, ServerOptions, WebSocketSecurity, string]>([
    [
      "a server certificate of another CA",
      fixtures.serverOfOtherCa,
      profile2({ ca: fixtures.ca }),
      "certificate",
    ],
    [
      "a CA the runtime's default store does not hold",
      fixtures.server,
      profile2(undefined),
      "certificate",
    ],
    [
      "a server certificate for another host name",
      fixtures.serverOfOtherName,
      profile2({ ca: fixtures.ca }),
      "identity-mismatch",
    ],
    [
      "a server that requires a client certificate at profile 2",
      { ...fixtures.server, ca: fixtures.ca, requestCert: true, rejectUnauthorized: true },
      profile2({ ca: fixtures.ca }),
      "certificate",
    ],
    [
      "a server that offers TLS 1.1 at most",
      {
        ...fixtures.server,
        minVersion: "TLSv1",
        maxVersion: "TLSv1.1",
        ciphers: "DEFAULT:@SECLEVEL=0",
      },
      profile2({ ca: fixtures.ca }),
      "protocol",
    ],
  ])("fails with tls on %s", async (_case, server, security, reason) => {
    const { url, peers } = await secureLoopback(server);
    const result = await connect(url, security);
    expect(result).toStrictEqual({ ok: false, error: { kind: "tls", reason } });
    expect(peers).toStrictEqual([]);
  });

  it("carries no key, certificate or runtime message in its failures", async () => {
    const failures: unknown[] = [];
    for (const server of [fixtures.serverOfOtherCa, fixtures.serverOfOtherName]) {
      const { url } = await secureLoopback(server);
      failures.push(await connect(url, profile3));
    }
    expect(failures).toMatchObject([{ ok: false }, { ok: false }]);
    const body = (pem: string): string => pem.split("\n").slice(1, -2).join("");
    const secrets = [fixtures.client.key, fixtures.client.cert, fixtures.ca].map(body);
    for (const text of [JSON.stringify(failures), String(failures)]) {
      for (const secret of secrets) {
        expect(secret.length).toBeGreaterThan(100);
        expect(text).not.toContain(secret.slice(0, 64));
      }
      expect(text).not.toMatch(/BEGIN|PRIVATE|unable to|altnames|does not match/);
    }
  });
});

describe("the TLS failure of a runtime error code", () => {
  it.each<readonly [unknown, string | undefined]>([
    ["UNABLE_TO_VERIFY_LEAF_SIGNATURE", "certificate"],
    ["DEPTH_ZERO_SELF_SIGNED_CERT", "certificate"],
    ["SELF_SIGNED_CERT_IN_CHAIN", "certificate"],
    ["CERT_HAS_EXPIRED", "certificate"],
    ["ERR_SSL_TLSV13_ALERT_CERTIFICATE_REQUIRED", "certificate"],
    ["ERR_TLS_CERT_ALTNAME_INVALID", "identity-mismatch"],
    ["EPROTO", "protocol"],
    ["ERR_SSL_WRONG_VERSION_NUMBER", "protocol"],
    ["ECONNRESET", undefined],
    ["ECONNREFUSED", undefined],
    [undefined, undefined],
    [42, undefined],
  ])("%s is %s", (code, reason) => {
    expect(tlsFailureOf(code)).toBe(reason);
  });
});

describe("whether the global WebSocket takes client TLS options", () => {
  it.each<readonly [string, object, boolean]>([
    ["Bun", { Bun: {}, process: { versions: { node: "24.3.0", bun: "1.4.5" } } }, true],
    [
      "Node 26, whose global WebSocket takes none",
      { process: { versions: { node: "26.13.1" } } },
      false,
    ],
    ["Deno, not probed", { Deno: {}, process: { versions: { node: "22.0.0" } } }, false],
    ["a browser", { navigator: {} }, false],
  ])("on %s: %s", (_case, scope, expected) => {
    expect(globalTakesTls(scope)).toBe(expected);
  });
});

describe("the global WebSocket of Bun", () => {
  it.each<readonly [string, { readonly tls?: { readonly ca: string } } | undefined]>([
    ["without TLS material", undefined],
    ["with trust anchors", { tls: { ca: "anchors" } }],
  ])("is told to verify the server certificate %s", (_case, options) => {
    const inits: unknown[] = [];
    vi.stubGlobal("Bun", {});
    vi.stubGlobal(
      "WebSocket",
      class {
        binaryType = "";
        constructor(_url: string, init: unknown) {
          inits.push(init);
        }
        addEventListener(): void {}
        close(): void {}
      },
    );
    globalClient().open(
      "wss://csms.example/AL1000",
      ["ocpp1.6"],
      { maxFrameBytes: 1 },
      () => {},
      options,
    );
    expect(inits).toStrictEqual([
      { protocols: ["ocpp1.6"], tls: { ...options?.tls, rejectUnauthorized: true } },
    ]);
  });
});
