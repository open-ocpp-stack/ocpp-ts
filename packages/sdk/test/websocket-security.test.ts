// The security profiles of a station connection (#26): the configurations it
// refuses before any I/O, and the Basic `Authorization` header it sends.
import { afterEach, describe, expect, it } from "vite-plus/test";

import WebSocket, { WebSocketServer } from "ws";

import { createStation } from "../src/index.js";
import {
  globalClient,
  globalTakesHeaders,
} from "../src/transports/websocket/adapters/global-client.js";
import { wsClient } from "../src/transports/websocket/adapters/ws-client.js";
import { close } from "../src/transports/websocket/close.js";
import type { ClientAdapter } from "../src/transports/websocket/core/client.js";
import { connectWebSocket } from "../src/transports/websocket/connect.js";
import type { WebSocketSecurity } from "../src/transports/websocket/security.js";
import { closeAll, later, loopback } from "./websocket-loopback.js";
import { offer16, offer201, offer21 } from "./session-peer.js";

afterEach(closeAll);

const KEY = "0001020304050607FFFFFFFFFFFFFFFFFFFFFFFF";
const HEADER = "Basic QUwxMDAwOgABAgMEBQYH////////////////";
const PASSWORD = "s3cret-Pass_word.0123";

interface Opened {
  readonly url: string;
  readonly headers: Readonly<Record<string, string>> | undefined;
}

/** An adapter that records its handshakes and never settles them. */
function fakeClient(capabilities: ClientAdapter["capabilities"]) {
  const opened: Opened[] = [];
  const client: ClientAdapter = {
    ...(capabilities === undefined ? {} : { capabilities }),
    open(url, _protocols, _limits, _done, options) {
      opened.push({ url, headers: options?.headers });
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
    ["profile 3, not yet supported", { security: { profile: 3 } }, "unsupported-profile"],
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
