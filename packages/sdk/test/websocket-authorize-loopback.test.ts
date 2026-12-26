// The refusals of a listener with a security profile (#26), over real
// sockets on the loopback: a station of this SDK, or a raw upgrade, against
// listenWebSocket through the ws server adapter. Each refusal opens no session.
import { connect } from "node:net";

import { afterEach, describe, expect, it } from "vite-plus/test";

import WebSocket from "ws";

import { createCsms, createStation, onEvent } from "../src/index.js";
import type { EndpointEvent } from "../src/index.js";
import { bunServerAdapter } from "../src/transports/websocket/adapters/bun-server.js";
import type { BunServer } from "../src/transports/websocket/adapters/bun-server.js";
import { wsClient } from "../src/transports/websocket/adapters/ws-client.js";
import type { AuthorizeRequest } from "../src/transports/websocket/authorize.js";
import { close } from "../src/transports/websocket/close.js";
import {
  BASIC_CHALLENGE,
  encodeBasicAuthorization,
} from "../src/transports/websocket/core/basic-auth.js";
import { connectWebSocket } from "../src/transports/websocket/connect.js";
import { listenWebSocket } from "../src/transports/websocket/listen.js";
import type { WebSocketSecurity } from "../src/transports/websocket/security.js";
import { closeAll, later, loopback, rawUpgrade } from "./websocket-loopback.js";
import { fromHex, until } from "./websocket-security-fixtures.js";
import { offer16 } from "./session-peer.js";

afterEach(closeAll);

// A 1.6 AuthorizationKey holding 0x3A, the colon of Basic, and 0xFF, not UTF-8.
const KEY = "3AFF3A00010203040506070809FF3A3A0A0B0C0D";
const WRONG = "00000000000000000000000000000000000000FF";

async function listening(
  security: { readonly profile: 1 | 2 },
  authorize: (request: AuthorizeRequest) => unknown = (request) => ({
    ok:
      request.credentials !== undefined &&
      request.credentials.password.join() === fromHex(KEY).join(),
  }),
) {
  const csms = createCsms({ offers: [offer16] });
  const told: EndpointEvent[] = [];
  onEvent(csms, "handshake-rejected", (event) => {
    told.push(event);
  });
  onEvent(csms, "connection-opened", (event) => void told.push(event));
  const { server, url } = await loopback();
  const listener = listenWebSocket(csms, {
    server,
    limits: { pingIntervalMs: 0 },
    security,
    authorize: authorize as () => { ok: true },
  });
  later(() => close(listener));
  return { url, told };
}

async function station(url: string, security?: WebSocketSecurity) {
  const result = await connectWebSocket(createStation({ offers: [offer16] }), {
    url: `${url}/ocpp`,
    identity: "AL1000",
    client: wsClient(WebSocket),
    limits: { pingIntervalMs: 0 },
    ...(security !== undefined && { security }),
  });
  if (result.ok) later(() => close(result.value));
  return result;
}

describe("a profile 1 listener over ws", () => {
  it("accepts a profile 1 station whose 1.6 key holds 0x3A and 0xFF", async () => {
    const asked: Uint8Array[] = [];
    const csms = await listening({ profile: 1 }, (request) => {
      if (request.credentials !== undefined) asked.push(request.credentials.password);
      return { ok: true };
    });
    const result = await station(csms.url, { profile: 1, password: KEY });
    expect(result.ok).toBe(true);
    await until(() => csms.told.length > 0);
    expect(csms.told.map(({ type }) => type)).toStrictEqual(["connection-opened"]);
    expect(asked).toStrictEqual([fromHex(KEY)]);
  });

  it.each<readonly [string, WebSocketSecurity | undefined]>([
    ["a wrong password", { profile: 1, password: WRONG }],
    ["no Authorization header", undefined],
  ])("refuses a station with %s: 401 to it, auth-refused told", async (_case, security) => {
    const csms = await listening({ profile: 1 });
    expect(await station(csms.url, security)).toStrictEqual({
      ok: false,
      error: { kind: "http-status", status: 401 },
    });
    await until(() => csms.told.length > 0);
    expect(csms.told).toMatchObject([
      { type: "handshake-rejected", failure: { kind: "auth-refused" }, identity: "AL1000" },
    ]);
    expect(csms.told).toHaveLength(1);
  });

  it.each<readonly [string, string]>([
    ["a username other than the identity", encodeBasicAuthorization("AL1001", fromHex(KEY))],
    ["a malformed header", "Basic QUwxMDAw"],
  ])("refuses a raw upgrade with %s with 401", async (_case, authorization) => {
    const csms = await listening({ profile: 1 });
    const answer = await rawUpgrade(csms.url, "/ocpp/AL1000", {
      "Sec-WebSocket-Protocol": "ocpp1.6",
      Authorization: authorization,
    });
    expect(answer.status).toBe(401);
    expect(answer.headers["www-authenticate"]).toBe('Basic realm="OCPP"');
    expect(csms.told).toMatchObject([{ failure: { kind: "auth-refused" } }]);
    expect(csms.told).toHaveLength(1);
  });

  it("answers 404 to an identity authorize does not know, as to a malformed one", async () => {
    const csms = await listening({ profile: 1 }, (request) =>
      request.identity === "AL1000" ? { ok: false, reason: "unknown-identity" } : { ok: false },
    );
    const authorization = encodeBasicAuthorization("AL1000", fromHex(KEY));
    const unknown = await rawUpgrade(csms.url, "/ocpp/AL1000", {
      "Sec-WebSocket-Protocol": "ocpp1.6",
      Authorization: authorization,
    });
    const malformed = await rawUpgrade(csms.url, "/ocpp/AL%", {
      "Sec-WebSocket-Protocol": "ocpp1.6",
      Authorization: authorization,
    });
    expect(unknown.status).toBe(404);
    expect(unknown.headers).not.toHaveProperty("www-authenticate");
    expect(unknown).toStrictEqual(malformed);
    expect(csms.told).toMatchObject([
      { failure: { kind: "identity", reason: "unknown" }, identity: "AL1000" },
      { failure: { kind: "identity", reason: "malformed" } },
    ]);
    expect(csms.told).toHaveLength(2);
  });

  it("keeps 401 with its Basic challenge when authorize refuses the credentials", async () => {
    const csms = await listening({ profile: 1 }, () => ({ ok: false }));
    const answer = await rawUpgrade(csms.url, "/ocpp/AL1000", {
      "Sec-WebSocket-Protocol": "ocpp1.6",
      Authorization: encodeBasicAuthorization("AL1000", fromHex(WRONG)),
    });
    expect(answer.status).toBe(401);
    expect(answer.headers["www-authenticate"]).toBe('Basic realm="OCPP"');
    expect(csms.told).toMatchObject([{ failure: { kind: "auth-refused" } }]);
    expect(csms.told).toHaveLength(1);
  });

  it("refuses with 401 when authorize throws", async () => {
    const csms = await listening({ profile: 1 }, () => {
      throw new Error(`no ${KEY}`);
    });
    expect(await station(csms.url, { profile: 1, password: KEY })).toMatchObject({
      error: { kind: "http-status", status: 401 },
    });
    await until(() => csms.told.length > 0);
    expect(csms.told).toMatchObject([{ failure: { kind: "auth-refused" } }]);
  });
});

describe("a profile 2 listener over ws", () => {
  it("drops a connection that is not secure with no answer", async () => {
    let asked = 0;
    const csms = await listening({ profile: 2 }, () => ({ ok: (asked += 1) > 0 }));
    expect(await station(csms.url, { profile: 1, password: KEY })).toStrictEqual({
      ok: false,
      error: { kind: "network", reason: "reset" },
    });
    await until(() => csms.told.length > 0);
    expect(csms.told).toMatchObject([
      { type: "handshake-rejected", failure: { kind: "tls", reason: "protocol" } },
    ]);
    expect(csms.told[0]).not.toHaveProperty("identity");
    expect(csms.told).toHaveLength(1);
    expect(asked).toBe(0);
  });

  it("drops an insecure raw upgrade with a malformed identity with no 404", async () => {
    const csms = await listening({ profile: 2 });
    await expect(
      rawUpgrade(csms.url, "/ocpp/AL%", {
        "Sec-WebSocket-Protocol": "ocpp1.6",
        Authorization: encodeBasicAuthorization("AL1000", fromHex(KEY)),
      }),
    ).rejects.toThrow();
    await until(() => csms.told.length > 0);
    expect(csms.told).toMatchObject([{ failure: { kind: "tls", reason: "protocol" } }]);
    expect(csms.told).toHaveLength(1);
  });
});

describe("a station that leaves while authorize runs", () => {
  it("releases its handshake as soon as authorize answers, not at the timeout", async () => {
    const csms = createCsms({ offers: [offer16] });
    const told: EndpointEvent[] = [];
    onEvent(csms, "handshake-rejected", (event) => void told.push(event));
    const { server, url } = await loopback();
    const answers: ((decision: { ok: true }) => void)[] = [];
    const listener = listenWebSocket(csms, {
      server,
      limits: { pingIntervalMs: 0, handshakeTimeoutMs: 60_000 },
      duplicates: "refuse",
      security: { profile: 1 },
      authorize: () => new Promise((resolve) => answers.push(resolve)),
    });
    later(() => close(listener));
    const { port } = new URL(url);
    const left = connect(Number(port), "127.0.0.1");
    later(() => void left.destroy());
    left.write(
      [
        "GET /ocpp/AL1000 HTTP/1.1",
        `Host: 127.0.0.1:${port}`,
        "Connection: Upgrade",
        "Upgrade: websocket",
        "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==",
        "Sec-WebSocket-Version: 13",
        "Sec-WebSocket-Protocol: ocpp1.6",
        `Authorization: ${encodeBasicAuthorization("AL1000", fromHex(KEY))}`,
        "",
        "",
      ].join("\r\n"),
    );
    await until(() => answers.length === 1);
    left.destroy();
    await new Promise((resolve) => setTimeout(resolve, 20));
    answers[0]?.({ ok: true });
    await until(() => told.length > 0);
    expect(told).toMatchObject([{ failure: { kind: "network" }, identity: "AL1000" }]);
    // Its slot and its claim are free: the reconnection is not refused with 409.
    const next = station(url, { profile: 1, password: KEY });
    await until(() => answers.length === 2);
    answers[1]?.({ ok: true });
    expect((await next).ok).toBe(true);
  });
});

// Both server adapters write a 401 by hand: the same challenge from each (#228).
describe("the 401 of the ws and the Bun server adapters", () => {
  it("carries the same Basic challenge on each", async () => {
    const authorization = encodeBasicAuthorization("AL1000", fromHex(WRONG));
    const viaWs = await listening({ profile: 1 }, () => ({ ok: false }));
    const fromWs = await rawUpgrade(viaWs.url, "/ocpp/AL1000", {
      "Sec-WebSocket-Protocol": "ocpp1.6",
      Authorization: authorization,
    });
    const adapter = bunServerAdapter();
    const listener = listenWebSocket(createCsms({ offers: [offer16] }), {
      server: adapter,
      limits: { pingIntervalMs: 0 },
      security: { profile: 1 },
      authorize: () => ({ ok: false }),
    });
    later(() => close(listener));
    // A Bun server that upgrades nothing: the request is refused before.
    const bun: BunServer = { upgrade: () => false, requestIP: () => ({ address: "127.0.0.1" }) };
    const fromBun = await adapter.fetch(
      new Request("http://127.0.0.1:8080/ocpp/AL1000", {
        headers: {
          Connection: "Upgrade",
          Upgrade: "websocket",
          "Sec-WebSocket-Protocol": "ocpp1.6",
          Authorization: authorization,
        },
      }),
      bun,
    );
    expect([fromWs.status, fromBun?.status]).toStrictEqual([401, 401]);
    expect(fromBun?.headers.get("www-authenticate")).toBe(fromWs.headers["www-authenticate"]);
    expect(fromWs.headers["www-authenticate"]).toBe(BASIC_CHALLENGE);
  });
});
