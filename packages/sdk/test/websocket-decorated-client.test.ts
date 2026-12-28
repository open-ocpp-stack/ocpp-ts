// `maxBufferedBytes` behind a client adapter that holds texts back (#484): the SDK checks
// the socket of `globalClient` itself, and hands the bound to an adapter that hides it.
// The adapter is the sample of docs/websocket.md, over a fake WHATWG `WebSocket` whose
// backlog the test sets. A real backlog is in websocket-unreported-writes.
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { NotTransmittedError, call, createStation, onEvent } from "../src/index.js";
import type { EndpointEvent } from "../src/index.js";
import { close, connectWebSocket, globalClient } from "../src/transports/websocket/index.js";
import type {
  ClientAdapter,
  ClientSocket,
  SocketListener,
  WebSocketClientLimits,
} from "../src/transports/websocket/index.js";
import { delayed } from "./samples/delayed-client.js";
import { countingIds, offer16, unwrap } from "./session-peer.js";

const DEFAULT = 4 * 1024 * 1024;
/** A Heartbeat, whose id has one digit: every one takes as many bytes. */
const size = '[2,"1","Heartbeat",{}]'.length;
const pause = (ms = 0) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** The sockets of the runtime, whose peer answers each CALL. */
class Fake extends EventTarget {
  static made: Fake[] = [];
  readyState = 1;
  bufferedAmount = 0;
  readonly protocol = "ocpp1.6";
  binaryType = "blob";
  readonly sent: string[] = [];
  constructor() {
    super();
    Fake.made.push(this);
    setTimeout(() => this.dispatchEvent(new Event("open")), 0);
  }
  send(text: string): void {
    this.sent.push(text);
    const [, id] = JSON.parse(text) as [2, string];
    const data = JSON.stringify([3, id, { currentTime: "2026-01-01T00:00:00Z" }]);
    queueMicrotask(() => this.dispatchEvent(Object.assign(new Event("message"), { data })));
  }
  /** Told later, as by a runtime. */
  close(): void {
    this.readyState = 2;
    setTimeout(() => this.end(), 0);
  }
  end(): void {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.dispatchEvent(Object.assign(new Event("close"), { code: 1006, wasClean: false }));
  }
}

const opened: { readonly state: string }[] = [];
beforeEach(() => {
  Fake.made = [];
  vi.stubGlobal("WebSocket", Fake);
});
afterEach(async () => {
  for (const connection of opened.splice(0)) await close(connection as never);
  vi.unstubAllGlobals();
});

async function connect(client: ClientAdapter, limits: WebSocketClientLimits = {}) {
  const station = createStation({ offers: [offer16], ids: countingIds() });
  const told: EndpointEvent[] = [];
  onEvent(station, "limit", (event) => void told.push(event));
  const connection = unwrap(
    await connectWebSocket(station, {
      url: "ws://h",
      identity: "CP1",
      client,
      limits: { pingIntervalMs: 0, ...limits },
      reconnect: { backoff: () => 0 },
    }),
  );
  opened.push(connection);
  return { connection, told, heartbeat: () => call(connection.session, "Heartbeat", {}) };
}

const adapters = [
  ["direct", () => globalClient()],
  ["held 0 ms", () => delayed(globalClient(), 0)],
  ["held 5 ms", () => delayed(globalClient(), 5)],
] as const;
const bounds = [
  ["the default bound", {}, DEFAULT],
  ["a bound of 64 bytes", { maxBufferedBytes: 64 }, 64],
  ["a bound given as undefined", { maxBufferedBytes: undefined } as never, DEFAULT],
] as const;

describe.each(adapters)("globalClient, %s", (name, client) => {
  it.each(bounds)("takes a text up to %s, and refuses the next byte", async (_, limits, bound) => {
    const { heartbeat, told } = await connect(client(), limits);
    const socket = Fake.made[0]!;
    // A socket that holds nothing takes one text whatever its size.
    expect((await heartbeat()).ok).toBe(true);
    socket.bufferedAmount = bound - size;
    expect((await heartbeat()).ok).toBe(true);
    socket.bufferedAmount = bound - size + 1;
    expect(await heartbeat()).toMatchObject({
      ok: false,
      error: { kind: "transport", cause: { name: "NotTransmittedError" } },
    });
    expect(socket.sent).toHaveLength(2);
    // Both end the connection; the SDK tells the limit that it checked itself.
    expect(socket.readyState).toBe(2);
    expect(told).toHaveLength(name === "direct" ? 1 : 0);
  });

  it("applies the same bound to the connection that follows", async () => {
    const { connection, heartbeat } = await connect(client(), { maxBufferedBytes: 64 });
    Fake.made[0]!.bufferedAmount = 64;
    expect(await heartbeat()).toMatchObject({ ok: false, error: { kind: "transport" } });
    await vi.waitFor(() => expect(Fake.made).toHaveLength(2));
    await vi.waitFor(() => expect(connection.state).toBe("connected"));
    const next = Fake.made[1]!;
    const again = () => call(connection.session, "Heartbeat", {});
    expect((await again()).ok).toBe(true);
    next.bufferedAmount = 64;
    expect(await again()).toMatchObject({ ok: false, error: { kind: "transport" } });
    expect(next.sent).toHaveLength(1);
  });
});

describe("a text held by an adapter", () => {
  it("is checked when the socket gets it, not when the adapter does", async () => {
    const { heartbeat } = await connect(delayed(globalClient(), 20), { maxBufferedBytes: 64 });
    const socket = Fake.made[0]!;
    // Full when the adapter takes the text, and empty when it hands it over.
    socket.bufferedAmount = 64;
    const drained = heartbeat();
    await pause();
    socket.bufferedAmount = 0;
    expect((await drained).ok).toBe(true);
    // The other way round.
    const filled = heartbeat();
    await pause();
    expect(socket.sent).toHaveLength(1);
    socket.bufferedAmount = 64;
    expect(await filled).toMatchObject({ ok: false, error: { kind: "transport" } });
    expect(socket.sent).toHaveLength(1);
  });

  it("is never sent once the connection has closed, and is known not to have left", async () => {
    const { heartbeat } = await connect(delayed(globalClient(), 10));
    const socket = Fake.made[0]!;
    const held = heartbeat();
    await pause();
    socket.end();
    expect(await held).toMatchObject({ ok: false, error: { kind: "transport" } });
    await pause(20);
    expect(Fake.made.flatMap(({ sent }) => sent)).toEqual([]);
  });
});

describe("the texts that an adapter holds together", () => {
  /** The socket of `delayed` over a fake one, with what each text was told. */
  async function holding(max: number | undefined) {
    const fake = { readyState: 1, bufferedAmount: 0, sent: [] as string[], ended: 0 };
    let listener: SocketListener | undefined;
    const inner: ClientSocket = {
      get readyState() {
        return fake.readyState;
      },
      get bufferedAmount() {
        return fake.bufferedAmount;
      },
      protocol: "ocpp1.6",
      send: (text) => void fake.sent.push(text),
      close: () => void fake.ended++,
      terminate: () => void fake.ended++,
      listen: (to) => void (listener = to),
    };
    const socket = await new Promise<ClientSocket>((resolve, reject) => {
      const client: ClientAdapter = {
        open(_url, _protocols, _limits, done) {
          done({ kind: "open", socket: inner });
          return () => {};
        },
      };
      const limits = { maxFrameBytes: 1024, ...(max !== undefined && { maxBufferedBytes: max }) };
      delayed(client, 5).open("ws://h", ["ocpp1.6"], limits, (outcome) =>
        outcome.kind === "open" ? resolve(outcome.socket) : reject(new Error(outcome.kind)),
      );
    });
    const closes: number[] = [];
    const ignored = () => {};
    socket.listen({
      text: ignored,
      binary: ignored,
      oversized: ignored,
      pong: ignored,
      error: ignored,
      close: (code) => void closes.push(code),
    });
    const told: unknown[][] = [];
    const write = (text: string) => {
      const mine: unknown[] = [];
      told.push(mine);
      socket.sendWithCompletion?.(text, (error) => void mine.push(error));
    };
    return { fake, socket, told, write, closes, end: () => listener?.close(1006, false) };
  }
  const refused = expect.any(NotTransmittedError) as unknown;

  it.each(["close", "terminate", "end"] as const)(
    "are each told once, and never sent, on %s",
    async (how) => {
      const { fake, socket, told, write, closes, end } = await holding(undefined);
      write("a");
      write("b");
      write("c");
      if (how === "end") end();
      else if (how === "close") socket.close(1000);
      else socket.terminate?.();
      expect(told).toEqual([[refused], [refused], [refused]]);
      // The end that follows, and the time they were held, tell nothing more.
      fake.readyState = 3;
      end();
      await pause(15);
      expect(told).toEqual([[refused], [refused], [refused]]);
      expect(fake.sent).toEqual([]);
      expect(closes).toEqual(how === "end" ? [1006, 1006] : [1006]);
    },
  );

  it("leave in order, and the one past the bound ends the others", async () => {
    const { fake, told, write } = await holding(4);
    write("a");
    write("b");
    await vi.waitFor(() => expect(told).toEqual([[undefined], [undefined]]));
    expect(fake.sent).toEqual(["a", "b"]);
    fake.bufferedAmount = 4;
    write("c");
    write("d");
    await vi.waitFor(() => expect(told.slice(2)).toEqual([[refused], [refused]]));
    await pause(15);
    expect(told.slice(2)).toEqual([[refused], [refused]]);
    expect(fake.sent).toEqual(["a", "b"]);
    expect(fake.ended).toBe(1);
  });

  it("are bounded and held by send too", async () => {
    const { fake, socket } = await holding(4);
    socket.send("larger than the bound");
    expect(fake.sent).toEqual([]);
    await vi.waitFor(() => expect(fake.sent).toEqual(["larger than the bound"]));
    fake.bufferedAmount = 4;
    socket.send("x");
    await vi.waitFor(() => expect(fake.ended).toBe(1));
    expect(fake.sent).toHaveLength(1);
  });

  it("fail with their connection, and the next one works", async () => {
    const { connection, heartbeat } = await connect(delayed(globalClient(), 10));
    const first = heartbeat();
    const second = heartbeat();
    await pause();
    Fake.made[0]!.end();
    expect(await first).toMatchObject({ ok: false, error: { kind: "transport" } });
    // The session had begun its write when the connection ended.
    expect((await second).ok).toBe(false);
    await vi.waitFor(() => expect(Fake.made).toHaveLength(2));
    await vi.waitFor(() => expect(connection.state).toBe("connected"));
    expect((await call(connection.session, "Heartbeat", {})).ok).toBe(true);
    expect(Fake.made.map(({ sent }) => sent.length)).toEqual([0, 1]);
  });
});

describe("a wrapped socket that tells when it wrote, as those of wsClient", () => {
  /** `done` of each text written, which the test calls. */
  function reporting(bufferedAmount: number) {
    const dones: ((error?: unknown) => void)[] = [];
    const socket: ClientSocket = {
      readyState: 1,
      bufferedAmount,
      protocol: "ocpp1.6",
      send: () => {},
      sendWithCompletion: (_text, done) => void dones.push(done),
      close: () => {},
      terminate: () => {},
      listen: () => {},
    };
    const inner: ClientAdapter = {
      open(_url, _protocols, _limits, done) {
        queueMicrotask(() => done({ kind: "open", socket }));
        return () => {};
      },
    };
    return { dones, inner };
  }

  it.each([
    ["not transmitted", new NotTransmittedError("Never left"), { kind: "transport" }],
    ["unknown", new Error("reset"), { kind: "outcome-unknown", reason: "transport" }],
  ])("keeps its own completion: %s", async (_, error, expected) => {
    // Past the bound, which is not for it.
    const { dones, inner } = reporting(DEFAULT * 2);
    const station = createStation({ offers: [offer16] });
    const connection = unwrap(
      await connectWebSocket(station, {
        url: "ws://h",
        identity: "CP1",
        client: delayed(inner, 0),
        limits: { handshakeTimeoutMs: 10 },
      }),
    );
    let settled = false;
    const outcome = call(connection.session, "Heartbeat", {}).finally(() => (settled = true));
    await vi.waitFor(() => expect(dones).toHaveLength(1));
    await pause(5);
    expect(settled).toBe(false);
    dones[0]!(error);
    expect(await outcome).toMatchObject({ ok: false, error: expected });
  });
});

it("is the adapter of docs/websocket.md", () => {
  const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
  const fixture = read("./samples/delayed-client.ts")
    .replace("../../src/rpc/index.js", "@open-ocpp-stack/ocpp-ts/rpc")
    .replace(
      "../../src/transports/websocket/index.js",
      "@open-ocpp-stack/ocpp-ts/transports/websocket",
    );
  expect(read("../../../docs/websocket.md")).toContain(fixture);
});
