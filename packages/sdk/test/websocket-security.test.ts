// The security profiles of a station connection (#26): the configurations it
// refuses before any I/O, and the Basic `Authorization` header it sends.
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import WebSocket, { WebSocketServer } from "ws";

import { createStation } from "../src/index.js";
import { createVirtualTime } from "../src/testing/index.js";
import {
  globalClient,
  globalTakesHeaders,
} from "../src/transports/websocket/adapters/global-client.js";
import { wsClient } from "../src/transports/websocket/adapters/ws-client.js";
import { close } from "../src/transports/websocket/close.js";
import type { ClientAdapter, ClientOpenOptions } from "../src/transports/websocket/core/client.js";
import { connectWebSocket } from "../src/transports/websocket/connect.js";
import type { WebSocketSecurity } from "../src/transports/websocket/security.js";
import { closeAll, later, loopback } from "./websocket-loopback.js";
import { offer12, offer15, offer16, offer201, offer21 } from "./session-peer.js";

afterEach(closeAll);

const KEY = "0001020304050607FFFFFFFFFFFFFFFFFFFFFFFF";
const HEADER = "Basic QUwxMDAwOgABAgMEBQYH////////////////";
const PASSWORD = "s3cret-Pass_word.0123";
// Stand-ins: the adapter is a fake, so the material is never parsed.
const CA = "-----BEGIN CERTIFICATE-----\ntrust anchor\n-----END CERTIFICATE-----\n";
const CLIENT_CERT = "-----BEGIN CERTIFICATE-----\nclient\n-----END CERTIFICATE-----\n";
const CLIENT_KEY = "-----BEGIN PRIVATE KEY-----\nclient key\n-----END PRIVATE KEY-----\n";
const TLS = { headers: true, tls: true } as const;
const PROFILE_3 = { profile: 3, tls: { cert: CLIENT_CERT, key: CLIENT_KEY } } as const;

interface Opened {
  readonly url: string;
  readonly headers: Readonly<Record<string, string>> | undefined;
  readonly tls?: ClientOpenOptions["tls"];
}

/** An adapter that records its handshakes and never settles them. */
function fakeClient(capabilities: ClientAdapter["capabilities"]) {
  const opened: Opened[] = [];
  const client: ClientAdapter = {
    ...(capabilities === undefined ? {} : { capabilities }),
    open(url, _protocols, _limits, _done, options) {
      opened.push({
        url,
        headers: options?.headers,
        ...(options?.tls === undefined ? {} : { tls: options.tls }),
      });
      return () => {};
    },
  };
  return { client, opened };
}

type Offers = Parameters<typeof createStation>[0]["offers"];
const station = (offers: Offers = [offer16]) => createStation({ offers });

/** Connects with an adapter that records, and gives the outcome, if any, after the I/O. */
async function attempt(options: {
  readonly url?: string;
  readonly identity?: string;
  readonly offers?: Offers;
  readonly security: unknown;
  readonly capabilities?: ClientAdapter["capabilities"];
}) {
  const { client, opened } = fakeClient(
    "capabilities" in options ? options.capabilities : { headers: true },
  );
  const settled: unknown[] = [];
  void connectWebSocket(station(options.offers), {
    url: options.url ?? "wss://csms.example/ocpp",
    identity: options.identity ?? "AL1000",
    client,
    security: options.security as WebSocketSecurity,
  }).then((outcome) => settled.push(outcome));
  for (let turn = 0; turn < 10; turn += 1) await Promise.resolve();
  return { opened, settled };
}

const refused = (reason: string) => [{ ok: false, error: { kind: "configuration", reason } }];

describe("the security of connectWebSocket", () => {
  it.each<readonly [string, unknown]>([
    ["no security", undefined],
    ["profile 0", { profile: 0 }],
  ])("sends no Authorization header with %s, over ws: or wss:", async (_case, security) => {
    for (const url of ["ws://csms.example", "wss://csms.example"]) {
      const { opened } = await attempt({ url, security });
      expect(opened).toStrictEqual([{ url: `${url}/AL1000`, headers: undefined }]);
    }
  });

  it("sends the raw bytes of a 1.6 key at profile 1, over ws: or wss:", async () => {
    for (const url of ["ws://csms.example", "wss://csms.example"]) {
      const { opened, settled } = await attempt({ url, security: { profile: 1, password: KEY } });
      expect(settled).toStrictEqual([]);
      expect(opened).toMatchObject([{ headers: { Authorization: HEADER } }]);
    }
  });

  it("sends the UTF-8 password of 2.0.1 and 2.1 at profile 2", async () => {
    const { opened } = await attempt({
      offers: [offer21, offer201],
      identity: "CP1",
      security: { profile: 2, password: PASSWORD },
    });
    expect(opened).toMatchObject([
      { headers: { Authorization: `Basic ${btoa(`CP1:${PASSWORD}`)}` } },
    ]);
  });

  it("calls a provider once per attempt, sync or async", async () => {
    const calls: string[] = [];
    const sync = await attempt({
      security: { profile: 1, password: () => (calls.push("sync"), KEY) },
    });
    const async = await attempt({
      security: { profile: 1, password: async () => (calls.push("async"), KEY) },
    });
    expect(calls).toStrictEqual(["sync", "async"]);
    expect([...sync.opened, ...async.opened]).toMatchObject([
      { headers: { Authorization: HEADER } },
      { headers: { Authorization: HEADER } },
    ]);
  });

  it.each<readonly [string, Parameters<typeof attempt>[0], string]>([
    ["an unknown profile", { security: { profile: 4, password: KEY } }, "unsupported-profile"],
    ["a security that is not an object", { security: "1" }, "unsupported-profile"],
    ["a password at profile 0", { security: { profile: 0, password: KEY } }, "unexpected-password"],
    ["no password at profile 1", { security: { profile: 1 } }, "missing-password"],
    [
      "profile 2 over ws:",
      { url: "ws://csms.example", security: { profile: 2, password: KEY } },
      "insecure-scheme",
    ],
    [
      "userinfo in the URL at profile 0",
      { url: "ws://id:pw@csms.example", security: undefined },
      "url-userinfo",
    ],
    [
      "userinfo in the URL at profile 1",
      { url: "wss://id@csms.example", security: { profile: 1, password: KEY } },
      "url-userinfo",
    ],
    [
      "an offer of 1.5 at profile 1",
      { offers: [offer16, offer15], security: { profile: 1, password: KEY } },
      "unsupported-profile",
    ],
    [
      "an offer of 1.2 at profile 3",
      { offers: [offer12], capabilities: TLS, security: { profile: 3, tls: {} } },
      "unsupported-profile",
    ],
    [
      "offers of 1.6 and 2.x at profile 1",
      { offers: [offer16, offer201], identity: "CP1", security: { profile: 1, password: KEY } },
      "mixed-password-encodings",
    ],
    [
      "an identity with a colon",
      { identity: "AL:1000", security: { profile: 1, password: KEY } },
      "identity-colon",
    ],
    [
      "an adapter that cannot send headers",
      { capabilities: undefined, security: { profile: 1, password: KEY } },
      "headers-unsupported",
    ],
    [
      "an adapter that says it cannot send headers",
      { capabilities: { headers: false }, security: { profile: 1, password: KEY } },
      "headers-unsupported",
    ],
    ["profile 3 without TLS material", { security: { profile: 3 } }, "missing-certificate"],
    [
      "profile 3 without a client certificate",
      { capabilities: TLS, security: { profile: 3, tls: { key: CLIENT_KEY } } },
      "missing-certificate",
    ],
    [
      "profile 3 without the key of its certificate",
      { capabilities: TLS, security: { profile: 3, tls: { cert: CLIENT_CERT } } },
      "missing-certificate",
    ],
    [
      "profile 3 over ws:",
      { url: "ws://csms.example", capabilities: TLS, security: PROFILE_3 },
      "insecure-scheme",
    ],
    [
      "a password at profile 3",
      { capabilities: TLS, security: { ...PROFILE_3, password: KEY } },
      "unexpected-password",
    ],
    [
      "TLS material at profile 0",
      { capabilities: TLS, security: { profile: 0, tls: { ca: CA } } },
      "unexpected-tls",
    ],
    [
      "a client certificate at profile 2",
      { capabilities: TLS, security: { profile: 2, password: KEY, tls: { cert: CLIENT_CERT } } },
      "unexpected-tls",
    ],
    [
      "TLS material at profile 1, even over wss:",
      { capabilities: TLS, security: { profile: 1, password: KEY, tls: { ca: CA } } },
      "unexpected-tls",
    ],
    [
      "TLS material that is not an object",
      { capabilities: TLS, security: { profile: 2, password: KEY, tls: CA } },
      "malformed-tls",
    ],
    [
      "a certificate that is not a string or a function",
      { capabilities: TLS, security: { profile: 3, tls: { cert: 1, key: CLIENT_KEY } } },
      "malformed-tls",
    ],
    [
      "a servername that is not a string",
      { capabilities: TLS, security: { profile: 2, password: KEY, tls: { servername: 1 } } },
      "malformed-tls",
    ],
    [
      "a certificate provider that throws",
      {
        capabilities: TLS,
        security: {
          profile: 3,
          tls: {
            cert: () => {
              throw new Error(CLIENT_KEY);
            },
            key: CLIENT_KEY,
          },
        },
      },
      "unavailable-tls",
    ],
    [
      "a key provider that rejects",
      {
        capabilities: TLS,
        security: {
          profile: 3,
          tls: { cert: CLIENT_CERT, key: () => Promise.reject(new Error(CLIENT_KEY)) },
        },
      },
      "unavailable-tls",
    ],
    [
      "a trust anchor provider that gives no string",
      { capabilities: TLS, security: { profile: 2, password: KEY, tls: { ca: () => 1 } } },
      "malformed-tls",
    ],
    [
      "profile 3 with an adapter that does not take TLS material",
      { capabilities: { headers: true }, security: PROFILE_3 },
      "tls-unsupported",
    ],
    [
      "profile 2 trust anchors with an adapter that says it cannot take them",
      {
        capabilities: { headers: true, tls: false },
        security: { profile: 2, password: KEY, tls: { ca: CA } },
      },
      "tls-unsupported",
    ],
  ])("refuses %s before any I/O", async (_case, options, reason) => {
    const { opened, settled } = await attempt(options);
    expect(settled).toStrictEqual(refused(reason));
    expect(opened).toStrictEqual([]);
  });

  it.each([
    ["31 hex digits", KEY.slice(0, 31)],
    ["15 bytes", KEY.slice(0, 30)],
    ["21 bytes", `${KEY}00`],
    ["not hex", `${KEY.slice(0, 38)}zz`],
    ["a number", 1234],
  ])("refuses a 1.6 key of %s", async (_case, password) => {
    const { opened, settled } = await attempt({ security: { profile: 1, password } });
    expect(settled).toStrictEqual(refused("malformed-password"));
    expect(opened).toStrictEqual([]);
  });

  it("takes 1.6 keys of 16 to 20 bytes, in any case", async () => {
    for (const password of [KEY.slice(0, 32), KEY.toLowerCase()]) {
      const { opened } = await attempt({ security: { profile: 1, password } });
      expect(opened).toHaveLength(1);
    }
  });

  it.each([
    ["15 characters", "a".repeat(15)],
    ["65 characters", "a".repeat(65)],
    ["a space", `${"a".repeat(16)} `],
    ["a character outside the charset", `${"a".repeat(16)}#`],
    ["a non-ASCII character", `${"a".repeat(16)}é`],
  ])("refuses a 2.x password of %s", async (_case, password) => {
    const { settled } = await attempt({
      offers: [offer201],
      identity: "CP1",
      security: { profile: 1, password },
    });
    expect(settled).toStrictEqual(refused("malformed-password"));
  });

  it("takes 2.x passwords of 16 to 64 characters of the charset", async () => {
    for (const password of ["*-_=:+|@.aZ09xxxx", "b".repeat(64)]) {
      const { opened } = await attempt({
        offers: [offer21],
        identity: "CP1",
        security: { profile: 1, password },
      });
      expect(opened).toHaveLength(1);
    }
  });

  it.each<readonly [string, () => unknown]>([
    [
      "throws",
      () => {
        throw new Error(`no ${KEY}`);
      },
    ],
    ["rejects", () => Promise.reject(new Error(`no ${KEY}`))],
    ["gives a malformed key", () => "00"],
  ])("refuses a provider that %s, with nothing of its error", async (_case, password) => {
    const { opened, settled } = await attempt({ security: { profile: 1, password } });
    const reason =
      _case === "gives a malformed key" ? "malformed-password" : "unavailable-password";
    expect(settled).toStrictEqual(refused(reason));
    expect(opened).toStrictEqual([]);
  });

  it("never lowers a profile: a refused profile 2 opens nothing", async () => {
    const { opened } = await attempt({
      url: "ws://csms.example",
      security: { profile: 2, password: () => KEY },
    });
    expect(opened).toStrictEqual([]);
  });

  it("carries no secret in any error it gives", async () => {
    const secrets = [KEY, KEY.toLowerCase(), HEADER.slice(6), PASSWORD, "id:pw", "pw"];
    const cases: Parameters<typeof attempt>[0][] = [
      { url: "ws://id:pw@csms.example", security: { profile: 1, password: KEY } },
      { security: { profile: 0, password: KEY } },
      { url: "ws://csms.example", security: { profile: 2, password: KEY } },
      { security: { profile: 1, password: `${KEY}0` } },
      { offers: [offer201], identity: "CP1", security: { profile: 1, password: `${PASSWORD} ` } },
      { security: { profile: 1, password: () => Promise.reject(new Error(KEY)) } },
      { capabilities: { headers: false }, security: { profile: 1, password: PASSWORD } },
    ];
    for (const options of cases) {
      const { settled } = await attempt(options);
      expect(settled).toHaveLength(1);
      for (const text of [JSON.stringify(settled), String(settled[0]), String(settled)]) {
        for (const secret of secrets) expect(text).not.toContain(secret);
      }
    }
  });
});

describe("the TLS material of connectWebSocket", () => {
  it("gives profile 3 its client certificate and no Authorization header", async () => {
    const { opened, settled } = await attempt({
      capabilities: { tls: true },
      security: { profile: 3, tls: { cert: CLIENT_CERT, key: CLIENT_KEY, ca: CA } },
    });
    expect(settled).toStrictEqual([]);
    expect(opened).toStrictEqual([
      {
        url: "wss://csms.example/ocpp/AL1000",
        headers: undefined,
        tls: { cert: CLIENT_CERT, key: CLIENT_KEY, ca: CA },
      },
    ]);
  });

  it("gives profile 2 its trust anchors and servername with the Authorization header", async () => {
    const { opened } = await attempt({
      capabilities: TLS,
      security: {
        profile: 2,
        password: KEY,
        // Never forwarded: the server certificate is always verified.
        tls: { ca: CA, servername: "csms.example", rejectUnauthorized: false } as never,
      },
    });
    expect(opened).toStrictEqual([
      {
        url: "wss://csms.example/ocpp/AL1000",
        headers: { Authorization: HEADER },
        tls: { ca: CA, servername: "csms.example" },
      },
    ]);
  });

  it("needs no TLS capability at profile 2 without TLS material", async () => {
    const { opened } = await attempt({
      capabilities: { headers: true },
      security: { profile: 2, password: KEY },
    });
    expect(opened).toStrictEqual([
      { url: "wss://csms.example/ocpp/AL1000", headers: { Authorization: HEADER } },
    ]);
  });

  it("calls each provider once per attempt, sync or async", async () => {
    const calls: string[] = [];
    const tls = {
      cert: () => (calls.push("cert"), CLIENT_CERT),
      key: async () => (calls.push("key"), CLIENT_KEY),
      ca: () => (calls.push("ca"), CA),
    };
    await attempt({ capabilities: TLS, security: { profile: 3, tls } });
    const { opened } = await attempt({ capabilities: TLS, security: { profile: 3, tls } });
    expect(calls.toSorted()).toStrictEqual(["ca", "ca", "cert", "cert", "key", "key"]);
    expect(opened).toMatchObject([{ tls: { cert: CLIENT_CERT, key: CLIENT_KEY, ca: CA } }]);
  });

  it("is refused by the global WebSocket of Node, which takes no client TLS options", async () => {
    const result = await connectWebSocket(station(), {
      url: "wss://127.0.0.1:1",
      identity: "AL1000",
      client: globalClient(),
      security: PROFILE_3,
    });
    expect(result).toStrictEqual({
      ok: false,
      error: { kind: "configuration", reason: "tls-unsupported" },
    });
  });

  describe("when NODE_TLS_REJECT_UNAUTHORIZED is 0", () => {
    afterEach(() => vi.unstubAllEnvs());

    it("refuses profile 2 over the global WebSocket of Node, which cannot verify anyway", async () => {
      vi.stubEnv("NODE_TLS_REJECT_UNAUTHORIZED", "0");
      const result = await connectWebSocket(station(), {
        url: "wss://127.0.0.1:1",
        identity: "AL1000",
        client: globalClient(),
        security: { profile: 2, password: KEY },
      });
      expect(result).toStrictEqual({
        ok: false,
        error: { kind: "configuration", reason: "tls-verification-disabled" },
      });
    });

    it.each<readonly [string, ClientAdapter["capabilities"], WebSocketSecurity, number]>([
      [
        "refuses profile 2 without the TLS capability",
        { headers: true },
        { profile: 2, password: KEY },
        0,
      ],
      ["opens profile 2 with the TLS capability", TLS, { profile: 2, password: KEY }, 1],
      ["opens profile 1, which has no TLS", { headers: true }, { profile: 1, password: KEY }, 1],
    ])("%s", async (_case, capabilities, security, count) => {
      vi.stubEnv("NODE_TLS_REJECT_UNAUTHORIZED", "0");
      const { opened, settled } = await attempt({ capabilities, security });
      expect(opened).toHaveLength(count);
      expect(settled).toStrictEqual(count === 0 ? refused("tls-verification-disabled") : []);
    });
  });

  it("fails as network when the adapter throws once the providers answered", async () => {
    const time = createVirtualTime();
    const client: ClientAdapter = {
      capabilities: { headers: true },
      open() {
        throw new Error(`adapter ${PASSWORD}`);
      },
    };
    const outcome = await connectWebSocket(createStation({ offers: [offer201], ...time }), {
      url: "ws://csms.example/ocpp",
      identity: "AL1000",
      client,
      limits: { handshakeTimeoutMs: 60_000 },
      security: { profile: 1, password: async () => PASSWORD },
    });
    // As without security (#25): what the adapter threw is not kept.
    expect(outcome).toStrictEqual({ ok: false, error: { kind: "network" } });
    expect(time.pending).toBe(0);
  });

  it("carries no TLS material in any error it gives", async () => {
    const secrets = [CLIENT_CERT, CLIENT_KEY, CA, "PRIVATE KEY"];
    const cases: Parameters<typeof attempt>[0][] = [
      { security: { profile: 0, tls: { key: CLIENT_KEY } } },
      { url: "ws://csms.example", capabilities: TLS, security: PROFILE_3 },
      { capabilities: { headers: true }, security: PROFILE_3 },
      { capabilities: TLS, security: { profile: 3, tls: { key: CLIENT_KEY } } },
      {
        capabilities: TLS,
        security: {
          profile: 3,
          tls: { cert: () => Promise.reject(new Error(CLIENT_KEY)), key: CLIENT_KEY },
        },
      },
    ];
    for (const options of cases) {
      const { settled } = await attempt(options);
      expect(settled).toHaveLength(1);
      for (const text of [JSON.stringify(settled), String(settled[0]), String(settled)]) {
        for (const secret of secrets) expect(text).not.toContain(secret);
      }
    }
  });
});

describe("the Authorization header on the wire", () => {
  it("is exactly the Basic header of the key, for a profile 1 station over ws", async () => {
    const { http, url } = await loopback();
    const server = new WebSocketServer({ server: http, handleProtocols: () => "ocpp1.6" });
    later(() => new Promise<void>((resolve) => server.close(() => resolve())));
    const seen: (string | undefined)[] = [];
    server.on("connection", (_socket, request) => seen.push(request.headers.authorization));
    const result = await connectWebSocket(station(), {
      url,
      identity: "AL1000",
      client: wsClient(WebSocket),
      security: { profile: 1, password: KEY },
    });
    if (!result.ok) throw new Error("Not connected");
    later(() => close(result.value));
    expect(seen).toStrictEqual([HEADER]);
  });

  it("is sent by the global WebSocket of this runtime too", async () => {
    const { http, url } = await loopback();
    const seen: (string | undefined)[] = [];
    http.on("upgrade", (request, socket) => {
      seen.push(request.headers.authorization);
      socket.destroy();
    });
    const client = globalClient();
    expect(client.capabilities).toStrictEqual({ headers: true });
    await connectWebSocket(station(), {
      url,
      identity: "AL1000",
      client,
      security: { profile: 1, password: KEY },
    });
    expect(seen).toStrictEqual([HEADER]);
  });
});

describe("whether the global WebSocket takes headers", () => {
  it.each<readonly [string, object, boolean]>([
    ["Node 22", { process: { versions: { node: "22.0.0" } } }, true],
    ["Node 26", { process: { versions: { node: "26.13.1" } } }, true],
    ["Bun", { Bun: {}, process: { versions: { node: "24.3.0", bun: "1.4.5" } } }, true],
    ["Node 21", { process: { versions: { node: "21.7.3" } } }, false],
    ["Deno, not probed", { Deno: {}, process: { versions: { node: "22.0.0" } } }, false],
    ["a browser, not probed", { navigator: {} }, false],
    ["a malformed Node version", { process: { versions: { node: "x" } } }, false],
  ])("on %s: %s", (_case, scope, expected) => {
    expect(globalTakesHeaders(scope)).toBe(expected);
  });
});
