// No secret of the security profiles (#26) reaches what the SDK gives back:
// accepted and refused runs of profiles 0 to 3, for 1.6 and 2.0.1, over real
// loopback sockets, and every configuration error of connectWebSocket. Each
// test collects every endpoint event of the station and of the CSMS, every
// failure and thrown error with its `cause` chain, and the values of
// connectWebSocket and listenWebSocket, then serializes each with
// JSON.stringify, String and util.inspect and looks for the secrets. Each test
// is self-contained, and checks that it collected every kind it is about.
import type { ServerOptions } from "node:https";
import { inspect } from "node:util";

import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import WebSocket, { WebSocketServer } from "ws";

import { createCsms, createStation, onEvent } from "../src/index.js";
import type { EndpointEvent } from "../src/index.js";
import { wsClient } from "../src/transports/websocket/adapters/ws-client.js";
import { wsServerAdapter } from "../src/transports/websocket/adapters/ws-server.js";
import type { Authorize } from "../src/transports/websocket/authorize.js";
import { close } from "../src/transports/websocket/close.js";
import { encodeBasicAuthorization } from "../src/transports/websocket/core/basic-auth.js";
import type { ClientAdapter } from "../src/transports/websocket/core/client.js";
import { connectWebSocket } from "../src/transports/websocket/connect.js";
import { listenWebSocket } from "../src/transports/websocket/listen.js";
import type {
  WebSocketConfigurationReason,
  WebSocketSecurity,
} from "../src/transports/websocket/security.js";
import { closeAll, later, loopback, rawUpgrade } from "./websocket-loopback.js";
import { fromHex, httpsLoopback, until as waitUntil } from "./websocket-security-fixtures.js";
import { offer16, offer201 } from "./session-peer.js";
import { CLIENT_SERIAL, tlsFixtures } from "./tls-fixtures.js";

afterEach(closeAll);

const fixtures = tlsFixtures();
const IDENTITY = "AL1000";
// The username of a header sent for IDENTITY by another station.
const OTHER_IDENTITY = "AL1001";
// A 1.6 AuthorizationKey holding 0x3A, the colon of Basic, and 0xFF, not UTF-8.
const KEY = "3AFF3A00010203040506070809FF3A3A0A0B0C0D";
const WRONG_KEY = "00000000000000000000000000000000000000FF";
// A 2.0.1 BasicAuthPassword (P2-201 §2.1.4) and a wrong one.
const PASSWORD = "Redact*Me-Pass_word=0123|@.";
const WRONG_PASSWORD = "Wrong*Pass-word_0123456789";
const USERINFO = "Userinfo-Secret-42";

const utf8 = (text: string) => new TextEncoder().encode(text);
const base64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const hex = (bytes: Uint8Array) =>
  Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");

/** Every form of a password that must not be found: as given, its bytes, its header. */
function formsOf(password: string, bytes: Uint8Array): string[] {
  const headers = [IDENTITY, OTHER_IDENTITY].map((username) =>
    encodeBasicAuthorization(username, bytes),
  );
  return [
    password,
    password.toLowerCase(),
    hex(bytes),
    hex(bytes).toUpperCase(),
    base64(bytes),
    ...headers,
    ...headers.map((header) => header.slice("Basic ".length)),
    bytes.join(),
    bytes.join(", "),
  ];
}

/** Each full line of the body of a PEM: a line of it, in any serialization, is a leak. */
const pemLines = (pem: string): string[] => pem.split("\n").filter((line) => line.length === 64);

const SECRETS: readonly string[] = [
  ...formsOf(KEY, fromHex(KEY)),
  ...formsOf(WRONG_KEY, fromHex(WRONG_KEY)),
  ...formsOf(PASSWORD, utf8(PASSWORD)),
  ...formsOf(WRONG_PASSWORD, utf8(WRONG_PASSWORD)),
  USERINFO,
  ...[fixtures.client, fixtures.clientOfOtherCa, fixtures.server, fixtures.serverOfOtherCa].flatMap(
    ({ key }) => pemLines(key),
  ),
];

const PASSWORDS: Readonly<Record<"1.6" | "2.0.1", { right: string; wrong: string }>> = {
  "1.6": { right: KEY, wrong: WRONG_KEY },
  "2.0.1": { right: PASSWORD, wrong: WRONG_PASSWORD },
};
const offerOf = (version: "1.6" | "2.0.1") => (version === "1.6" ? offer16 : offer201);
const passwordOf = (version: "1.6" | "2.0.1", password: Uint8Array): boolean =>
  password.join() === (version === "1.6" ? fromHex(KEY) : utf8(PASSWORD)).join();

const TYPES = [
  "session-opened",
  "session-ended",
  "message-queued",
  "frame",
  "handler-error",
  "invalid-payload",
  "compatibility",
  "late-response",
  "invalid-response",
  "call-result-error",
  "overload",
  "receive-error",
  "refused-frame",
  "write-failure",
  "handshake-rejected",
  "connection-opened",
  "connection-closed",
  "reconnect-scheduled",
  "limit",
] as const satisfies readonly EndpointEvent["type"][];
// Every type of event is listened to: a new one fails to compile here.
const everyType: [Exclude<EndpointEvent["type"], (typeof TYPES)[number]>] extends [never]
  ? true
  : never = true;

// Every reason of a configuration error, each of which the test below must meet.
const REASONS = {
  "unsupported-profile": true,
  "unexpected-password": true,
  "missing-password": true,
  "insecure-scheme": true,
  "url-userinfo": true,
  "mixed-password-encodings": true,
  "identity-colon": true,
  "malformed-password": true,
  "unavailable-password": true,
  "headers-unsupported": true,
  "unexpected-tls": true,
  "missing-certificate": true,
  "malformed-tls": true,
  "unavailable-tls": true,
  "tls-unsupported": true,
  "tls-verification-disabled": true,
} as const satisfies { readonly [R in WebSocketConfigurationReason]: true };

/** What a test collected, to serialize, and the kinds it saw. */
interface Collected {
  readonly items: unknown[];
  readonly kinds: Set<string>;
}
const record = (): Collected => ({ items: [], kinds: new Set() });

/** Keeps `value` and, for an error, every error of its `cause` chain. */
function keep(into: Collected, value: unknown): void {
  into.items.push(value);
  for (let cause = value; cause instanceof Error && cause.cause !== undefined;) {
    cause = cause.cause;
    into.items.push(cause);
  }
}

/** Every event of `endpoint`, kept as told. */
function listenAll(into: Collected, endpoint: Parameters<typeof onEvent>[0]) {
  const told: EndpointEvent[] = [];
  for (const type of TYPES) {
    onEvent(endpoint as never, type, (event: EndpointEvent) => {
      told.push(event);
      keep(into, event);
    });
  }
  return told;
}

const until = (check: () => boolean) => waitUntil(check, 400);

/** A CSMS of `version` at `profile`, over ws or, with `tls`, over HTTPS. */
async function csms(
  into: Collected,
  version: "1.6" | "2.0.1",
  profile: 0 | 1 | 2 | 3,
  options: {
    readonly tls?: ServerOptions;
    readonly authorize?: Authorize;
    /** The serial number a profile 3 `authorize` accepts with: that of the client certificate by default. */
    readonly serialNumber?: string;
  } = {},
) {
  const endpoint = createCsms({ offers: [offerOf(version)] });
  const told = listenAll(into, endpoint);
  let server;
  let url: string;
  if (options.tls === undefined) {
    ({ server, url } = await loopback());
  } else {
    const https = await httpsLoopback(options.tls);
    server = wsServerAdapter(WebSocketServer, https.https);
    url = https.url;
  }
  const authorize: Authorize =
    options.authorize ??
    ((request) => ({
      ok: request.credentials !== undefined && passwordOf(version, request.credentials.password),
    }));
  const serialNumber = options.serialNumber ?? CLIENT_SERIAL;
  const limits = { pingIntervalMs: 0 };
  const listener =
    profile === 0
      ? listenWebSocket(endpoint, { server, limits })
      : profile === 3
        ? listenWebSocket(endpoint, {
            server,
            limits,
            security: { profile },
            authorize: () => ({ ok: true, serialNumber }),
          })
        : listenWebSocket(endpoint, { server, limits, security: { profile }, authorize });
  keep(into, listener);
  later(() => close(listener));
  return { base: url, url: `${url}/ocpp`, told };
}

/** A station of `version` with `security`, against `url`: closed at once when accepted. */
async function station(
  into: Collected,
  csmsTold: readonly EndpointEvent[],
  version: "1.6" | "2.0.1",
  url: string,
  security?: WebSocketSecurity,
) {
  const endpoint = createStation({ offers: [offerOf(version)] });
  const told = listenAll(into, endpoint);
  const before = csmsTold.length;
  const result = await connectWebSocket(endpoint, {
    url,
    identity: IDENTITY,
    client: wsClient(WebSocket),
    limits: { pingIntervalMs: 0 },
    ...(security !== undefined && { security }),
  });
  keep(into, result);
  if (result.ok) {
    into.kinds.add("accepted");
    await close(result.value);
    await until(() => csmsTold.some(({ type }) => type === "connection-closed"));
    await until(() => told.some(({ type }) => type === "connection-closed"));
  } else {
    const { error } = result;
    into.kinds.add(`station:${error.kind}${"reason" in error ? `:${error.reason}` : ""}`);
    keep(into, error);
    await until(() => csmsTold.length > before);
  }
  for (const event of csmsTold.slice(before)) {
    if (event.type === "handshake-rejected") {
      const { failure } = event;
      into.kinds.add(`csms:${failure.kind}${"reason" in failure ? `:${failure.reason}` : ""}`);
    }
  }
  return result;
}

/** Fails, naming the leak, when a serialization of what was collected holds a secret. */
function expectNoSecret(into: Collected): number {
  let serialized = 0;
  for (const item of into.items) {
    const texts = [
      JSON.stringify(item) ?? "",
      String(item),
      inspect(item, { depth: Infinity, showHidden: true, breakLength: Infinity }),
    ];
    for (const text of texts) {
      serialized += 1;
      for (const secret of SECRETS) {
        if (text.includes(secret)) {
          expect.fail(`${JSON.stringify(secret)} leaks in ${text.slice(0, 200)}`);
        }
      }
    }
  }
  return serialized;
}

const p2 = (version: "1.6" | "2.0.1", password = PASSWORDS[version].right): WebSocketSecurity => ({
  profile: 2,
  password,
  tls: { ca: fixtures.ca },
});
const p3 = (client = fixtures.client): WebSocketSecurity => ({
  profile: 3,
  tls: { ca: fixtures.ca, cert: client.cert, key: () => client.key },
});
const tls2: ServerOptions = fixtures.server;
const tls3: ServerOptions = {
  ...fixtures.server,
  ca: fixtures.ca,
  requestCert: true,
  rejectUnauthorized: false,
};

describe("the secrets of a run over ws, at profiles 0 and 1", () => {
  it.each<"1.6" | "2.0.1">(["1.6", "2.0.1"])(
    "are in no event, failure or value, %s",
    async (version) => {
      const into = record();
      const { right, wrong } = PASSWORDS[version];
      const open = await csms(into, version, 0);
      await station(into, open.told, version, open.url);
      const one = await csms(into, version, 1);
      await station(into, one.told, version, one.url, { profile: 1, password: right });
      await station(into, one.told, version, one.url, { profile: 1, password: wrong });
      await station(into, one.told, version, one.url);
      // A username other than the identity, with the right password.
      const other = encodeBasicAuthorization(
        OTHER_IDENTITY,
        version === "1.6" ? fromHex(KEY) : utf8(PASSWORD),
      );
      const before = one.told.length;
      keep(
        into,
        await rawUpgrade(one.base, `/ocpp/${IDENTITY}`, {
          "Sec-WebSocket-Protocol": version === "1.6" ? "ocpp1.6" : "ocpp2.0.1",
          Authorization: other,
        }),
      );
      await until(() => one.told.length > before);
      for (const [name, authorize] of [
        ["refusing", () => ({ ok: false as const })],
        [
          "throwing",
          () => {
            throw new Error(`no ${right}`, { cause: new Error(right) });
          },
        ],
        ["rejecting", () => Promise.reject(new Error(`no ${right}`, { cause: right }))],
      ] as const) {
        const refusing = await csms(into, version, 1, { authorize });
        const result = await station(into, refusing.told, version, refusing.url, {
          profile: 1,
          password: right,
        });
        expect(result, name).toMatchObject({ ok: false, error: { kind: "http-status" } });
      }
      // A profile 2 listener over ws: the upgrade is not secure.
      const insecure = await csms(into, version, 2);
      await station(into, insecure.told, version, insecure.url, { profile: 1, password: right });

      expect([...into.kinds].sort()).toStrictEqual([
        "accepted",
        "csms:auth-refused",
        "csms:tls:protocol",
        "station:http-status",
        "station:network",
      ]);
      expect(into.items.filter((item) => item instanceof Error).length).toBe(0);
      expect(expectNoSecret(into)).toBeGreaterThanOrEqual(120);
    },
  );
});

describe("the secrets of a run over TLS, at profiles 2 and 3", () => {
  it.each<"1.6" | "2.0.1">(["1.6", "2.0.1"])(
    "are in no event, failure or value, %s",
    async (version) => {
      const into = record();
      const two = await csms(into, version, 2, { tls: tls2 });
      await station(into, two.told, version, two.url, p2(version));
      await station(into, two.told, version, two.url, p2(version, PASSWORDS[version].wrong));
      const three = await csms(into, version, 3, { tls: tls3 });
      await station(into, three.told, version, three.url, p3());
      // Missing, then untrusted, client certificate.
      await station(into, three.told, version, three.url, p2(version));
      await station(into, three.told, version, three.url, p3(fixtures.clientOfOtherCa));
      // A verified client certificate whose CN is not the serial number of the station.
      const mismatched = await csms(into, version, 3, { tls: tls3, serialNumber: "SN-0002-TEST" });
      await station(into, mismatched.told, version, mismatched.url, p3());
      // The station refuses a server certificate of another CA, at profiles 2 and 3.
      for (const [profile, security] of [
        [2, p2(version)],
        [3, p3()],
      ] as const) {
        const untrusted = await csms(into, version, profile, {
          tls: { ...tls3, ...fixtures.serverOfOtherCa },
        });
        const result = await connectWebSocket(createStation({ offers: [offerOf(version)] }), {
          url: untrusted.url,
          identity: IDENTITY,
          client: wsClient(WebSocket),
          security,
        });
        keep(into, result);
        if (!result.ok && result.error.kind === "tls") {
          into.kinds.add(`station:tls:${result.error.reason}`);
        }
      }

      expect([...into.kinds].sort()).toStrictEqual([
        "accepted",
        "csms:auth-refused",
        "csms:tls:certificate",
        "csms:tls:identity-mismatch",
        "station:http-status",
        "station:network",
        "station:tls:certificate",
      ]);
      expect(expectNoSecret(into)).toBeGreaterThanOrEqual(90);
    },
  );
});

describe("the configuration errors of connectWebSocket", () => {
  it("carry no secret, nor the error of a provider", async () => {
    const into = record();
    const leaking = new Error(`provider failed: ${PASSWORD} ${KEY} ${fixtures.client.key}`, {
      cause: new Error(fixtures.client.key),
    });
    const noHeaders: ClientAdapter = { ...wsClient(WebSocket), capabilities: { tls: true } };
    const noTls: ClientAdapter = { ...wsClient(WebSocket), capabilities: { headers: true } };
    const cases: readonly (readonly [
      WebSocketConfigurationReason,
      {
        readonly security: unknown;
        readonly url?: string;
        readonly identity?: string;
        readonly versions?: readonly ("1.6" | "2.0.1")[];
        readonly client?: ClientAdapter;
      },
    ])[] = [
      ["unsupported-profile", { security: { profile: 4, password: KEY } }],
      ["unexpected-password", { security: { profile: 0, password: KEY } }],
      ["unexpected-password", { security: { ...p3(), password: KEY } }],
      ["missing-password", { security: { profile: 1 } }],
      ["insecure-scheme", { security: p2("1.6"), url: "ws://csms.invalid/ocpp" }],
      [
        "url-userinfo",
        {
          security: { profile: 1, password: KEY },
          url: `wss://station:${USERINFO}@csms.invalid/ocpp`,
        },
      ],
      [
        "mixed-password-encodings",
        { security: { profile: 1, password: KEY }, versions: ["1.6", "2.0.1"] },
      ],
      ["identity-colon", { security: { profile: 1, password: KEY }, identity: "AL:1000" }],
      ["malformed-password", { security: { profile: 1, password: PASSWORD } }],
      [
        "malformed-password",
        { security: { profile: 1, password: `${PASSWORD}!` }, versions: ["2.0.1"] },
      ],
      [
        "unavailable-password",
        {
          security: {
            profile: 1,
            password: () => {
              throw leaking;
            },
          },
        },
      ],
      [
        "unavailable-password",
        { security: { profile: 1, password: () => Promise.reject(leaking) }, versions: ["2.0.1"] },
      ],
      ["headers-unsupported", { security: { profile: 1, password: KEY }, client: noHeaders }],
      ["unexpected-tls", { security: { profile: 1, password: KEY, tls: { ca: fixtures.ca } } }],
      [
        "unexpected-tls",
        {
          security: { ...p2("1.6"), tls: { cert: fixtures.client.cert, key: fixtures.client.key } },
        },
      ],
      ["missing-certificate", { security: { profile: 3, tls: { key: fixtures.client.key } } }],
      ["malformed-tls", { security: { profile: 3, tls: { cert: 1, key: fixtures.client.key } } }],
      ["malformed-tls", { security: { profile: 3, tls: { ...p3().tls, key: () => 42 } } }],
      [
        "unavailable-tls",
        {
          security: {
            profile: 3,
            tls: {
              cert: fixtures.client.cert,
              key: () => {
                throw leaking;
              },
            },
          },
        },
      ],
      [
        "unavailable-tls",
        { security: { profile: 3, tls: { ...p3().tls, key: () => Promise.reject(leaking) } } },
      ],
      ["tls-unsupported", { security: p3(), client: noTls }],
    ];
    for (const [reason, options] of cases) {
      const versions = options.versions ?? ["1.6"];
      const endpoint = createStation({
        offers: versions.length === 1 ? [offerOf(versions[0] ?? "1.6")] : [offer16, offer201],
      });
      listenAll(into, endpoint);
      const result = await connectWebSocket(endpoint, {
        url: options.url ?? "wss://csms.invalid/ocpp",
        identity: options.identity ?? IDENTITY,
        client: options.client ?? wsClient(WebSocket),
        security: options.security as WebSocketSecurity,
      });
      expect(result, reason).toStrictEqual({ ok: false, error: { kind: "configuration", reason } });
      keep(into, result);
      if (!result.ok && result.error.kind === "configuration") into.kinds.add(result.error.reason);
    }
    vi.stubEnv("NODE_TLS_REJECT_UNAUTHORIZED", "0");
    try {
      const endpoint = createStation({ offers: [offer16] });
      listenAll(into, endpoint);
      const result = await connectWebSocket(endpoint, {
        url: "wss://csms.invalid/ocpp",
        identity: IDENTITY,
        client: noTls,
        security: { profile: 2, password: PASSWORDS["1.6"].right },
      });
      expect(result).toStrictEqual({
        ok: false,
        error: { kind: "configuration", reason: "tls-verification-disabled" },
      });
      keep(into, result);
      into.kinds.add("tls-verification-disabled");
    } finally {
      vi.unstubAllEnvs();
    }
    // A URL that is not one, or not ws:, throws: its userinfo is not in the error.
    for (const url of [
      `wss://station:${USERINFO}@[csms.invalid/ocpp`,
      `https://station:${USERINFO}@csms.invalid/ocpp`,
    ]) {
      try {
        await connectWebSocket(createStation({ offers: [offer16] }), { url, identity: IDENTITY });
        expect.fail("Expected a TypeError");
      } catch (error) {
        expect(error).toBeInstanceOf(TypeError);
        keep(into, error);
        into.kinds.add("thrown");
      }
    }

    expect([...into.kinds].sort()).toStrictEqual([...Object.keys(REASONS), "thrown"].sort());
    expect(everyType).toBe(true);
    expect(expectNoSecret(into)).toBeGreaterThan(60);
  });
});
