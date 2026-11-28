// The security profiles of a listener (#26): the order of its checks, the
// Basic header it requires at profiles 1 and 2, the transport security it
// requires from profile 2, and `authorize`, over a fake adapter on virtual
// time.
import { inspect } from "node:util";

import { afterEach, describe, expect, it } from "vite-plus/test";

import { createCsms } from "../src/index.js";
import type { EndpointEvent } from "../src/index.js";
import { endpointInternals } from "../src/rpc/endpoint.js";
import { createSeededIds, createVirtualTime } from "../src/testing/index.js";
import type { AuthorizeRequest } from "../src/transports/websocket/authorize.js";
import { close } from "../src/transports/websocket/close.js";
import { encodeBasicAuthorization } from "../src/transports/websocket/core/basic-auth.js";
import type { ServerAdapter, UpgradeRequest } from "../src/transports/websocket/core/server.js";
import type {
  AcceptedSocket,
  PeerCertificate,
  SocketListener,
} from "../src/transports/websocket/core/socket.js";
import { listenWebSocket } from "../src/transports/websocket/listen.js";
import type { WebSocketListener } from "../src/transports/websocket/listen.js";
import { offer16, offer201 } from "./session-peer.js";

const PASSWORD = "s3cret-Pass_word.0123";
const basic = (username: string, password = PASSWORD) =>
  encodeBasicAuthorization(username, new TextEncoder().encode(password));

interface FakeSocket extends AcceptedSocket {
  readonly closes: number[];
  readonly peer: SocketListener;
}

interface FakeRequest extends UpgradeRequest {
  answer?: { accepted: string | undefined } | { refused: number } | "aborted";
  complete(): FakeSocket;
}

interface Connection {
  readonly headers?: Readonly<Record<string, string>>;
  readonly secure?: boolean | undefined;
  readonly peerCertificate?: PeerCertificate | undefined;
  readonly protocols?: readonly string[];
}

/** An adapter whose requests a test makes; `hold` keeps their accept pending. */
function adapter(options: { hold?: boolean } = {}) {
  let upgrade: ((request: UpgradeRequest) => void) | undefined;
  const server: ServerAdapter = {
    listen(next) {
      upgrade = next;
      return () => {};
    },
  };
  const request = (path: string, connection: Connection = {}): FakeRequest => {
    const headers = new Map(
      Object.entries(connection.headers ?? {}).map(([name, value]) => [name.toLowerCase(), value]),
    );
    const info = {
      path,
      header: (name: string) => headers.get(name.toLowerCase()),
      remoteAddress: "192.0.2.1",
      // Given as written, an explicit undefined included: some adapters write it.
      ...("secure" in connection && { secure: connection.secure }),
      ...("peerCertificate" in connection && { peerCertificate: connection.peerCertificate }),
    };
    let peer: SocketListener | undefined;
    const made: FakeSocket = {
      readyState: 1,
      closes: [],
      connection: info,
      get peer() {
        if (peer === undefined) throw new Error("Nothing listens");
        return peer;
      },
      send: () => {},
      close(code) {
        made.closes.push(code);
        queueMicrotask(() => peer?.close(code, true));
      },
      listen(listener) {
        peer = listener;
      },
    };
    let done: ((socket: AcceptedSocket | undefined) => void) | undefined;
    const fake: FakeRequest = {
      connection: info,
      protocols: connection.protocols ?? ["ocpp1.6", "ocpp2.0.1"],
      accept(protocol, next) {
        fake.answer = { accepted: protocol };
        done = next;
        if (!options.hold) next(made);
      },
      refuse: (status) => void (fake.answer = { refused: status }),
      abort: () => void (fake.answer = "aborted"),
      complete() {
        if (options.hold) done?.(made);
        return made;
      },
    };
    if (upgrade === undefined) throw new Error("Not listening");
    upgrade(fake);
    return fake;
  };
  return { server, request };
}

/** A certificate summary, verified by the TLS layer unless told otherwise. */
const certificate = (verified = true): PeerCertificate =>
  Object.freeze({
    subjectCN: "SN-0001",
    subjectAltNames: Object.freeze([]),
    fingerprint256: "AA:BB",
    verified,
  });

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

function setup(offers: Parameters<typeof createCsms>[0]["offers"] = [offer16]) {
  const time = createVirtualTime();
  const csms = createCsms({
    offers,
    clock: time.clock,
    scheduler: time.scheduler,
    ids: createSeededIds(1),
  });
  const told: EndpointEvent[] = [];
  endpointInternals(csms, "csms").events.on((event) => told.push(event));
  const types = () => told.map(({ type }) => type);
  return { time, csms, told, types };
}

/** An `authorize` that records each request and answers with `answer`. */
function recording(answer: (request: AuthorizeRequest) => unknown = () => ({ ok: true })) {
  const asked: AuthorizeRequest[] = [];
  const authorize = (request: AuthorizeRequest) => {
    asked.push(request);
    return answer(request) as { ok: true; serialNumber: string };
  };
  return { asked, authorize };
}

const listeners: WebSocketListener[] = [];
afterEach(async () => {
  await Promise.all(listeners.splice(0).map((listener) => close(listener)));
});
function listen(...args: Parameters<typeof listenWebSocket>): WebSocketListener {
  const listener = listenWebSocket(...args);
  listeners.push(listener);
  return listener;
}

describe("the security of listenWebSocket", () => {
  it.each([1, 2, 3])("throws a TypeError at profile %i without authorize", (profile) => {
    const { csms } = setup();
    const { server } = adapter();
    const options = { server, security: { profile } } as Parameters<typeof listenWebSocket>[1];
    expect(() => listenWebSocket(csms, options)).toThrow(TypeError);
  });

  it.each<readonly [string, object]>([
    ["profile 4", { security: { profile: 4 }, authorize: () => ({ ok: true }) }],
    ["a security that is not one", { security: "1", authorize: () => ({ ok: true }) }],
    ["an authorize that is not a function", { security: { profile: 1 }, authorize: true }],
  ])("throws a TypeError with %s", (_case, security) => {
    const { csms } = setup();
    const { server } = adapter();
    const options = { server, ...security } as Parameters<typeof listenWebSocket>[1];
    expect(() => listenWebSocket(csms, options)).toThrow(TypeError);
  });

  it("asks authorize, at profile 0, with what it knows and never the header", async () => {
    const { csms, types } = setup([offer201]);
    const fake = adapter();
    const { asked, authorize } = recording();
    listen(csms, { server: fake.server, authorize });
    const request = fake.request("/ocpp/CP1", { headers: { Authorization: basic("CP1") } });
    expect(request.answer).toBeUndefined();
    await settle();
    expect(request.answer).toStrictEqual({ accepted: "ocpp2.0.1" });
    expect(types()).toStrictEqual(["connection-opened", "session-opened"]);
    expect(asked).toMatchObject([
      {
        identity: "CP1",
        version: "2.0.1",
        subprotocol: "ocpp2.0.1",
        credentials: { username: "CP1" },
        secure: false,
        remoteAddress: "192.0.2.1",
      },
    ]);
    expect(Object.keys(asked[0] ?? {}).sort()).toStrictEqual(
      ["credentials", "identity", "remoteAddress", "secure", "subprotocol", "version"].sort(),
    );
    expect(asked[0]?.credentials?.password).toStrictEqual(new TextEncoder().encode(PASSWORD));
    expect(JSON.stringify(asked)).not.toContain(PASSWORD);
    expect(JSON.stringify(asked)).not.toContain(String(PASSWORD.charCodeAt(0)));
  });

  it("keeps the password out of every rendering of the request, and readable", async () => {
    const { csms } = setup();
    const fake = adapter();
    const { asked, authorize } = recording();
    listen(csms, { server: fake.server, authorize });
    fake.request("/CP1", { headers: { Authorization: basic("CP1") } });
    await settle();
    const [request] = asked;
    const credentials = request?.credentials;
    const password = new TextEncoder().encode(PASSWORD);
    expect(credentials?.password).toStrictEqual(password);
    expect(credentials?.username).toBe("CP1");
    const renderings = [
      inspect(request, { depth: Infinity }),
      inspect(credentials, { depth: Infinity, showHidden: false }),
      JSON.stringify(request),
      String(credentials),
      `${Object.keys(credentials ?? {}).join()}`,
      Object.values(credentials ?? {})
        .map(String)
        .join(),
    ];
    for (const rendering of renderings) {
      expect(rendering).not.toContain(PASSWORD);
      expect(rendering).not.toContain(password.join(", "));
      expect(rendering).not.toContain(password.join());
    }
    expect(Object.keys(credentials ?? {})).toStrictEqual(["username"]);
    expect(inspect(credentials)).toContain("[redacted]");
  });

  it.each<readonly [string, Connection]>([
    ["no header at profile 0", {}],
    ["a malformed header at profile 0", { headers: { Authorization: "Basic !!" } }],
  ])("asks authorize without credentials with %s", async (_case, connection) => {
    const { csms } = setup();
    const fake = adapter();
    const { asked, authorize } = recording();
    listen(csms, { server: fake.server, authorize });
    fake.request("/CP1", connection);
    await settle();
    expect(asked).toHaveLength(1);
    expect(asked[0]).not.toHaveProperty("credentials");
  });

  it("passes the credentials at profile 3, without requiring them", async () => {
    const { csms } = setup();
    const fake = adapter();
    const { asked, authorize } = recording(() => ({ ok: true, serialNumber: "SN-0001" }));
    listen(csms, { server: fake.server, security: { profile: 3 }, authorize });
    fake.request("/CP1", { secure: true, peerCertificate: certificate() });
    fake.request("/CP2", {
      secure: true,
      peerCertificate: certificate(),
      headers: { Authorization: basic("other") },
    });
    await settle();
    expect(asked.map((request) => request.credentials?.username)).toStrictEqual([
      undefined,
      "other",
    ]);
    expect(asked.map(({ secure }) => secure)).toStrictEqual([true, true]);
  });

  it.each<readonly [string, Connection]>([
    ["no Authorization header", {}],
    ["a header that is not Basic", { headers: { Authorization: "Bearer abc" } }],
    ["a malformed Basic header", { headers: { Authorization: "Basic Q1AxOg=" } }],
    ["a username other than the identity", { headers: { Authorization: basic("CP2") } }],
  ])("refuses with 401, without asking authorize, %s at profile 1", async (_case, connection) => {
    const { csms, told } = setup();
    const fake = adapter();
    const { asked, authorize } = recording();
    listen(csms, { server: fake.server, security: { profile: 1 }, authorize });
    const request = fake.request("/CP1", connection);
    await settle();
    expect(request.answer).toStrictEqual({ refused: 401 });
    expect(asked).toStrictEqual([]);
    expect(told).toStrictEqual([
      {
        type: "handshake-rejected",
        failure: { kind: "auth-refused" },
        identity: "CP1",
        sequence: 1,
        endpointSequence: 1,
        at: expect.any(String),
      },
    ]);
  });

  it.each<readonly [string, Connection]>([
    ["an adapter that does not tell", {}],
    ["a connection that is not secure", { secure: false }],
    ["an adapter that writes secure: undefined", { secure: undefined, peerCertificate: undefined }],
  ])("aborts with no answer, from profile 2, %s", async (_case, connection) => {
    for (const profile of [2, 3] as const) {
      const { csms, told } = setup();
      const fake = adapter();
      const { asked, authorize } = recording();
      listen(csms, { server: fake.server, security: { profile }, authorize });
      const request = fake.request("/CP1", {
        ...connection,
        headers: { Authorization: basic("CP1") },
      });
      await settle();
      expect(request.answer).toBe("aborted");
      expect(asked).toStrictEqual([]);
      expect(told).toMatchObject([
        { type: "handshake-rejected", failure: { kind: "tls", reason: "protocol" } },
      ]);
      expect(told[0]).not.toHaveProperty("identity");
      expect(told).toHaveLength(1);
    }
  });

  it.each<readonly [string, Connection]>([
    ["no client certificate", { secure: true }],
    [
      "an adapter that writes peerCertificate: undefined",
      { secure: true, peerCertificate: undefined },
    ],
    [
      "a client certificate the TLS layer did not verify",
      { secure: true, peerCertificate: certificate(false) },
    ],
    [
      "a verified field that is not true",
      {
        secure: true,
        peerCertificate: { ...certificate(), verified: "yes" as unknown as boolean },
      },
    ],
  ])("aborts with no answer, at profile 3, %s", async (_case, connection) => {
    const { csms, told } = setup();
    const fake = adapter();
    const { asked, authorize } = recording();
    listen(csms, { server: fake.server, security: { profile: 3 }, authorize });
    const request = fake.request("/CP1", connection);
    await settle();
    expect(request.answer).toBe("aborted");
    expect(asked).toStrictEqual([]);
    expect(told).toMatchObject([
      { type: "handshake-rejected", failure: { kind: "tls", reason: "certificate" } },
    ]);
    expect(told[0]).not.toHaveProperty("identity");
    expect(told).toHaveLength(1);
  });

  // TLS refusals abort with no HTTP answer, before the subprotocol and the
  // identity are looked at: an unverified peer learns nothing of the listener.
  it.each<readonly [string, 2 | 3, string, Connection, string]>([
    [
      "an unverified certificate and no subprotocol it offers, at profile 3",
      3,
      "/CP1",
      { secure: true, peerCertificate: certificate(false), protocols: ["ocpp9.9"] },
      "certificate",
    ],
    [
      "an insecure connection and a malformed identity, at profile 2",
      2,
      "/CP%",
      { secure: false, headers: { Authorization: basic("CP1") } },
      "protocol",
    ],
  ])("aborts with no answer %s", async (_case, profile, path, connection, reason) => {
    const { csms, told } = setup();
    const fake = adapter();
    const { asked, authorize } = recording();
    listen(csms, { server: fake.server, security: { profile }, authorize });
    const request = fake.request(path, connection);
    await settle();
    expect(request.answer).toBe("aborted");
    expect(asked).toStrictEqual([]);
    expect(told).toMatchObject([{ type: "handshake-rejected", failure: { kind: "tls", reason } }]);
    expect(told).toHaveLength(1);
  });

  it("asks authorize, at profile 3, with the verified certificate", async () => {
    const { csms } = setup();
    const fake = adapter();
    const { asked, authorize } = recording(() => ({ ok: true, serialNumber: "SN-0001" }));
    listen(csms, { server: fake.server, security: { profile: 3 }, authorize });
    const request = fake.request("/CP1", { secure: true, peerCertificate: certificate() });
    await settle();
    expect(request.answer).toStrictEqual({ accepted: "ocpp1.6" });
    expect(asked.map(({ peerCertificate }) => peerCertificate)).toStrictEqual([certificate()]);
  });

  it("accepts at profile 3 when the serial number of authorize is the CN", async () => {
    const { csms, types } = setup();
    const fake = adapter();
    const { authorize } = recording(() => ({ ok: true, serialNumber: "SN-0001" }));
    listen(csms, { server: fake.server, security: { profile: 3 }, authorize });
    const request = fake.request("/CP1", { secure: true, peerCertificate: certificate() });
    await settle();
    expect(request.answer).toStrictEqual({ accepted: "ocpp1.6" });
    expect(types()).toStrictEqual(["connection-opened", "session-opened"]);
  });

  // A00.FR.405 / A00.FR.511: the CN of a profile 3 station is its serial
  // number, which authorize gives and the SDK compares, fail-closed.
  it.each<readonly [string, unknown, PeerCertificate]>([
    ["another serial number", { ok: true, serialNumber: "SN-0002" }, certificate()],
    ["a serial number in another case", { ok: true, serialNumber: "sn-0001" }, certificate()],
    ["no serial number", { ok: true }, certificate()],
    ["an empty serial number", { ok: true, serialNumber: "" }, certificate()],
    ["a serial number that is not a string", { ok: true, serialNumber: 1 }, certificate()],
    [
      "another serial number, with the reason of an unknown identity",
      { ok: true, serialNumber: "SN-0002", reason: "unknown-identity" },
      certificate(),
    ],
    [
      "a certificate with no CN",
      { ok: true, serialNumber: "SN-0001" },
      Object.freeze({
        subjectAltNames: Object.freeze([]),
        fingerprint256: "AA:BB",
        verified: true,
      }),
    ],
    [
      "an empty serial number against an empty CN",
      { ok: true, serialNumber: "" },
      Object.freeze({ ...certificate(), subjectCN: "" }),
    ],
  ])("drops with no answer, at profile 3, %s", async (_case, decision, peerCertificate) => {
    const { csms, told } = setup();
    const fake = adapter();
    const { asked, authorize } = recording(() => decision);
    listen(csms, { server: fake.server, security: { profile: 3 }, authorize });
    const request = fake.request("/CP1", { secure: true, peerCertificate });
    await settle();
    expect(asked).toHaveLength(1);
    expect(request.answer).toBe("aborted");
    expect(told).toStrictEqual([
      {
        type: "handshake-rejected",
        failure: { kind: "tls", reason: "identity-mismatch" },
        identity: "CP1",
        sequence: 1,
        endpointSequence: 1,
        at: expect.any(String),
      },
    ]);
    expect(JSON.stringify(told)).not.toMatch(/SN-|sn-/);
  });

  it.each<readonly [string, () => unknown]>([
    ["refuses", () => ({ ok: false, serialNumber: "SN-0001" })],
    ["rejects", () => Promise.reject(new Error("SN-0001"))],
    [
      "answers with a serial number that throws",
      () => ({
        ok: true,
        get serialNumber(): string {
          throw new Error("SN-0001");
        },
      }),
    ],
  ])("refuses with 401, at profile 3, when authorize %s", async (_case, answer) => {
    const { csms, told } = setup();
    const fake = adapter();
    const { authorize } = recording(answer);
    listen(csms, { server: fake.server, security: { profile: 3 }, authorize });
    const request = fake.request("/CP1", { secure: true, peerCertificate: certificate() });
    await settle();
    expect(request.answer).toStrictEqual({ refused: 401 });
    expect(told).toMatchObject([
      { type: "handshake-rejected", failure: { kind: "auth-refused" }, identity: "CP1" },
    ]);
    expect(told).toHaveLength(1);
  });

  // #215: the 404 SHOULD of J16 §3.2, J201 §3.2 and J21 §3.3, as the
  // application's opt-in; every other refusal keeps 401.
  it.each<readonly [string, 1 | 2 | 3 | undefined, Connection]>([
    ["profile 0", undefined, {}],
    ["profile 1", 1, { headers: { Authorization: basic("CP1") } }],
    ["profile 2", 2, { secure: true, headers: { Authorization: basic("CP1") } }],
    ["profile 3", 3, { secure: true, peerCertificate: certificate() }],
  ])(
    "answers 404 to an identity authorize does not know, at %s",
    async (_c, profile, connection) => {
      const { csms, told } = setup();
      const fake = adapter();
      const { asked, authorize } = recording(() => ({ ok: false, reason: "unknown-identity" }));
      const security = profile === undefined ? {} : { security: { profile } };
      const options = { server: fake.server, ...security, authorize };
      listen(csms, options as Parameters<typeof listenWebSocket>[1]);
      const request = fake.request("/CP1", connection);
      await settle();
      expect(asked).toHaveLength(1);
      expect(request.answer).toStrictEqual({ refused: 404 });
      // A partial match, so that the event fields other changes add (such
      // as an endpoint-wide sequence) leave it standing; the failure itself
      // stays exact.
      expect(told).toMatchObject([
        { type: "handshake-rejected", identity: "CP1", sequence: 1, at: expect.any(String) },
      ]);
      expect(told).toHaveLength(1);
      expect(told.map((event) => ("failure" in event ? event.failure : undefined))).toStrictEqual([
        { kind: "identity", reason: "unknown" },
      ]);
    },
  );

  it.each<readonly [string, unknown]>([
    ["a plain refusal", { ok: false }],
    ["another reason", { ok: false, reason: "bogus" }],
    ["a reason that is not a string", { ok: false, reason: 404 }],
    ["a reason in another case", { ok: false, reason: "Unknown-Identity" }],
    ["the reason with no ok", { reason: "unknown-identity" }],
    ["the reason with an ok that is not false", { ok: "false", reason: "unknown-identity" }],
  ])("keeps 401 and auth-refused for %s", async (_case, decision) => {
    for (const profile of [1, 3] as const) {
      const { csms, told } = setup();
      const fake = adapter();
      const { authorize } = recording(() => decision);
      listen(csms, { server: fake.server, security: { profile }, authorize });
      const request = fake.request("/CP1", {
        secure: true,
        peerCertificate: certificate(),
        headers: { Authorization: basic("CP1") },
      });
      await settle();
      expect(request.answer).toStrictEqual({ refused: 401 });
      expect(told).toMatchObject([
        { type: "handshake-rejected", failure: { kind: "auth-refused" }, identity: "CP1" },
      ]);
      expect(told).toHaveLength(1);
    }
  });

  it("leaves the CN alone at profile 2, whatever serial number authorize gives", async () => {
    const { csms } = setup();
    const fake = adapter();
    const { authorize } = recording(() => ({ ok: true, serialNumber: "SN-0002" }));
    listen(csms, { server: fake.server, security: { profile: 2 }, authorize });
    const request = fake.request("/CP1", {
      secure: true,
      peerCertificate: certificate(),
      headers: { Authorization: basic("CP1") },
    });
    await settle();
    expect(request.answer).toStrictEqual({ accepted: "ocpp1.6" });
  });

  it("passes an unverified certificate to authorize at profile 2, which decides", async () => {
    const { csms } = setup();
    const fake = adapter();
    const { asked, authorize } = recording();
    listen(csms, { server: fake.server, security: { profile: 2 }, authorize });
    fake.request("/CP1", {
      secure: true,
      peerCertificate: certificate(false),
      headers: { Authorization: basic("CP1") },
    });
    await settle();
    expect(asked.map(({ peerCertificate }) => peerCertificate?.verified)).toStrictEqual([false]);
  });

  it("accepts a secure connection at profile 2 with the Basic header of its identity", async () => {
    const { csms, types } = setup();
    const fake = adapter();
    const { asked, authorize } = recording();
    listen(csms, { server: fake.server, security: { profile: 2 }, authorize });
    const request = fake.request("/CP1", {
      secure: true,
      headers: { Authorization: basic("CP1") },
    });
    await settle();
    expect(request.answer).toStrictEqual({ accepted: "ocpp1.6" });
    expect(asked).toMatchObject([{ secure: true, credentials: { username: "CP1" } }]);
    expect(types()).toStrictEqual(["connection-opened", "session-opened"]);
  });

  it.each<readonly [string, () => unknown]>([
    ["refuses", () => ({ ok: false })],
    [
      "throws",
      () => {
        throw new Error(`leak ${PASSWORD}`);
      },
    ],
    ["rejects", () => Promise.reject(new Error(`leak ${PASSWORD}`))],
    ["answers something else", () => ({ ok: "yes" })],
    ["answers nothing", () => undefined],
  ])("refuses with 401 when authorize %s", async (_case, answer) => {
    const { csms, told } = setup();
    const fake = adapter();
    const { authorize } = recording(answer);
    listen(csms, { server: fake.server, security: { profile: 1 }, authorize });
    const request = fake.request("/CP1", { headers: { Authorization: basic("CP1") } });
    await settle();
    expect(request.answer).toStrictEqual({ refused: 401 });
    expect(told).toMatchObject([
      { type: "handshake-rejected", failure: { kind: "auth-refused" }, identity: "CP1" },
    ]);
    expect(told).toHaveLength(1);
    expect(JSON.stringify(told)).not.toContain("leak");
  });
});

describe("a handshake waiting for authorize", () => {
  /** An `authorize` whose answers the test gives. */
  function deferred() {
    const answers: ((decision: { ok: boolean }) => void)[] = [];
    const authorize = () =>
      new Promise<{ ok: true }>((resolve) => answers.push(resolve as (d: { ok: boolean }) => void));
    return { answers, authorize };
  }

  it("stays pending under its timeout, and an answer after it opens nothing", async () => {
    const { csms, time, told } = setup();
    const fake = adapter();
    const { answers, authorize } = deferred();
    listen(csms, { server: fake.server, authorize, limits: { handshakeTimeoutMs: 50 } });
    const request = fake.request("/CP1");
    await time.advance(50);
    expect(request.answer).toBe("aborted");
    expect(told).toMatchObject([{ failure: { kind: "timeout" }, identity: "CP1" }]);
    answers[0]?.({ ok: true });
    await settle();
    expect(request.answer).toBe("aborted");
    expect(told).toHaveLength(1);
  });

  it("is aborted by the close of the listener, and an answer after it opens nothing", async () => {
    const { csms, told } = setup();
    const fake = adapter();
    const { answers, authorize } = deferred();
    const listener = listenWebSocket(csms, { server: fake.server, authorize });
    const request = fake.request("/CP1");
    await close(listener);
    expect(request.answer).toBe("aborted");
    answers[0]?.({ ok: true });
    await settle();
    expect(request.answer).toBe("aborted");
    expect(told).toMatchObject([{ failure: { kind: "aborted" }, identity: "CP1" }]);
    expect(told).toHaveLength(1);
  });

  it("counts against the pending handshakes", async () => {
    const { csms } = setup();
    const fake = adapter();
    const { authorize } = deferred();
    listen(csms, { server: fake.server, authorize, limits: { maxPendingHandshakes: 1 } });
    fake.request("/CP1");
    expect(fake.request("/CP2").answer).toStrictEqual({ refused: 503 });
  });

  it("calls onConnection only once authorize allows, and never when it refuses", async () => {
    const { csms, types } = setup();
    const fake = adapter();
    const { answers, authorize } = deferred();
    const given: string[] = [];
    const onConnection = (connection: { readonly identity: string }) =>
      void given.push(connection.identity);
    listen(csms, { server: fake.server, authorize, onConnection });
    const allowed = fake.request("/CP1");
    const refused = fake.request("/CP2");
    await settle();
    expect([allowed.answer, refused.answer, given]).toStrictEqual([undefined, undefined, []]);
    answers[1]?.({ ok: false });
    await settle();
    expect(refused.answer).toStrictEqual({ refused: 401 });
    expect(given).toStrictEqual([]);
    answers[0]?.({ ok: true });
    await settle();
    expect(allowed.answer).toStrictEqual({ accepted: "ocpp1.6" });
    expect(given).toStrictEqual(["CP1"]);
    expect(types()).toStrictEqual(["handshake-rejected", "connection-opened", "session-opened"]);
  });
});

describe("a second connection of an identity, with authorize", () => {
  /** Lets in only the password of the test. */
  const authorize = (request: AuthorizeRequest) => ({
    ok:
      request.credentials !== undefined &&
      new TextDecoder().decode(request.credentials.password) === PASSWORD,
  });

  it.each(["replace", "refuse"] as const)(
    "is refused with 401, not 409, when unauthorized, leaving the first untouched (%s)",
    async (duplicates) => {
      const { csms, told, types } = setup();
      const fake = adapter();
      listen(csms, { server: fake.server, security: { profile: 1 }, authorize, duplicates });
      const first = fake.request("/CP1", { headers: { Authorization: basic("CP1") } });
      await settle();
      const wrong = basic("CP1", "not-the-password-0123");
      const second = fake.request("/CP1", { headers: { Authorization: wrong } });
      await settle();
      expect(second.answer).toStrictEqual({ refused: 401 });
      expect(first.complete().closes).toStrictEqual([]);
      expect(types()).toStrictEqual(["connection-opened", "session-opened", "handshake-rejected"]);
      expect(told.at(-1)).toMatchObject({ failure: { kind: "auth-refused" }, identity: "CP1" });
    },
  );

  it.each([
    ["2.0.1", offer201, "ocpp2.0.1"],
    ["1.6", offer16, "ocpp1.6"],
  ] as const)(
    "leaves a live CP1 untouched when another case of it is refused by authorize (%s)",
    async (_version, offer, protocol) => {
      const { csms, told } = setup([offer]);
      const fake = adapter();
      const byIdentity = (request: AuthorizeRequest) => ({ ok: request.identity === "CP1" });
      listen(csms, { server: fake.server, authorize: byIdentity, duplicates: "replace" });
      const first = fake.request("/CP1", { protocols: [protocol] });
      await settle();
      const second = fake.request("/cp1", { protocols: [protocol] });
      await settle();
      expect(second.answer).toStrictEqual({ refused: 401 });
      expect(first.complete().closes).toStrictEqual([]);
      expect(told.at(-1)).toMatchObject({ failure: { kind: "auth-refused" }, identity: "cp1" });
    },
  );

  it("replaces the first once authorized, or is refused with 409 after authorize", async () => {
    for (const duplicates of ["replace", "refuse"] as const) {
      const { csms, told } = setup();
      const fake = adapter();
      listen(csms, { server: fake.server, security: { profile: 1 }, authorize, duplicates });
      const header = { Authorization: basic("CP1") };
      const first = fake.request("/CP1", { headers: header });
      await settle();
      const second = fake.request("/CP1", { headers: header });
      // Nothing happens to the first while authorize has not answered.
      expect(second.answer).toBeUndefined();
      expect(first.complete().closes).toStrictEqual([]);
      await settle();
      if (duplicates === "replace") {
        expect(second.answer).toStrictEqual({ accepted: "ocpp1.6" });
        expect(first.complete().closes).toStrictEqual([1000]);
        expect(told.filter(({ type }) => type === "connection-opened")).toHaveLength(2);
      } else {
        expect(second.answer).toStrictEqual({ refused: 409 });
        expect(first.complete().closes).toStrictEqual([]);
        expect(told.at(-1)).toMatchObject({ failure: { kind: "duplicate-identity" } });
      }
    }
  });
});
