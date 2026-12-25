// The `ws` server adapter over real sockets on the loopback (ADR 0016): what
// a station reads on the wire of each handshake.
import type { Duplex } from "node:stream";
import { deflateRawSync } from "node:zlib";

import { afterEach, describe, expect, it } from "vite-plus/test";

import WebSocket from "ws";

import { createCsms } from "../src/index.js";
import type { EndpointEvent } from "../src/index.js";
import { endpointInternals } from "../src/rpc/endpoint.js";
import { close } from "../src/transports/websocket/close.js";
import { listenWebSocket } from "../src/transports/websocket/listen.js";
import {
  closeAll,
  later,
  loopback,
  rawSocket,
  rawUpgrade,
  spyServer,
  until,
} from "./websocket-loopback.js";
import { isDeepFrozen } from "./deep-frozen.js";
import { offer16, offer201 } from "./session-peer.js";

afterEach(closeAll);

async function listening(
  offers: Parameters<typeof createCsms>[0]["offers"] = [offer16],
  limits = {},
  seen?: string[],
  options: { readonly compression?: boolean } = {},
) {
  const csms = createCsms({ offers });
  const told: EndpointEvent[] = [];
  endpointInternals(csms, "csms").events.on((event) => told.push(event));
  const { http, server: given, url } = await loopback();
  const server = seen === undefined ? given : spyServer(given, seen);
  const listener = listenWebSocket(csms, {
    server,
    limits: { pingIntervalMs: 0, ...limits },
    ...options,
  });
  later(() => close(listener));
  return { csms, told, url, http };
}

describe("the ws server adapter", () => {
  it("completes a handshake with no acceptable subprotocol without the header", async () => {
    const { url, told } = await listening();
    const answer = await rawUpgrade(url, "/ocpp/CP1", {
      "Sec-WebSocket-Protocol": "ocpp2.1, chat",
    });
    expect(answer.status).toBe(101);
    expect(answer.headers).not.toHaveProperty("sec-websocket-protocol");
    const absent = await rawUpgrade(url, "/ocpp/CP1");
    expect(absent.status).toBe(101);
    expect(absent.headers).not.toHaveProperty("sec-websocket-protocol");
    expect(told.map(({ type }) => type)).toStrictEqual([
      "handshake-rejected",
      "handshake-rejected",
    ]);
  });

  it("selects the subprotocol, and permessage-deflate with no context takeover", async () => {
    const { url } = await listening();
    const answer = await rawUpgrade(url, "/ocpp/CP1", {
      "Sec-WebSocket-Protocol": "ocpp2.1, ocpp1.6",
      "Sec-WebSocket-Extensions": "permessage-deflate; client_max_window_bits",
    });
    expect(answer.status).toBe(101);
    expect(answer.headers["sec-websocket-protocol"]).toBe("ocpp1.6");
    expect(answer.headers["sec-websocket-extensions"]).toBe(
      "permessage-deflate; server_no_context_takeover; client_no_context_takeover",
    );
  });

  it("negotiates no permessage-deflate when compression is false", async () => {
    const { url } = await listening([offer16], {}, undefined, { compression: false });
    const answer = await rawUpgrade(url, "/ocpp/CP1", {
      "Sec-WebSocket-Protocol": "ocpp1.6",
      "Sec-WebSocket-Extensions": "permessage-deflate; client_max_window_bits",
    });
    expect(answer.status).toBe(101);
    expect(answer.headers).not.toHaveProperty("sec-websocket-extensions");
  });

  it("reports permessage-deflate on connection-opened when the ws listener and the station negotiate it", async () => {
    const { url, told } = await listening();
    const answer = await rawUpgrade(url, "/ocpp/CP1", {
      "Sec-WebSocket-Protocol": "ocpp1.6",
      "Sec-WebSocket-Extensions": "permessage-deflate; server_max_window_bits=9",
    });
    expect(answer.headers["sec-websocket-extensions"]).toBe(
      "permessage-deflate; server_max_window_bits=9; server_no_context_takeover; client_no_context_takeover",
    );
    await until(() => told.some(({ type }) => type === "connection-opened"));
    const opened = told.find(({ type }) => type === "connection-opened");
    expect(opened).toMatchObject({ compression: "permessage-deflate" });
    expect(isDeepFrozen(opened)).toBe(true);
  });

  it("reports none when the listener has compression off, and when the station offers none", async () => {
    const off = await listening([offer16], {}, undefined, { compression: false });
    const offered = await rawUpgrade(off.url, "/ocpp/CP1", {
      "Sec-WebSocket-Protocol": "ocpp1.6",
      "Sec-WebSocket-Extensions": "permessage-deflate; client_max_window_bits",
    });
    expect(offered.status).toBe(101);
    const on = await listening();
    const silent = await rawUpgrade(on.url, "/ocpp/CP1", { "Sec-WebSocket-Protocol": "ocpp1.6" });
    expect(silent.status).toBe(101);
    for (const { told } of [off, on]) {
      await until(() => told.some(({ type }) => type === "connection-opened"));
      expect(told.find(({ type }) => type === "connection-opened")).toMatchObject({
        compression: "none",
      });
    }
  });

  // ws answers 400 to an offer whose window it cannot honour once given a
  // window of its own (lib/permessage-deflate.js `acceptAsServer`): none is set.
  it("accepts permessage-deflate whatever window the station asks for", async () => {
    const { url } = await listening();
    const answer = await rawUpgrade(url, "/ocpp/CP1", {
      "Sec-WebSocket-Protocol": "ocpp1.6",
      "Sec-WebSocket-Extensions": "permessage-deflate; server_max_window_bits=9",
    });
    expect(answer.status).toBe(101);
    expect(answer.headers["sec-websocket-extensions"]).toContain("server_max_window_bits=9");
  });

  it("refuses a message that inflates beyond maxFrameBytes, with 1009, buffering none of it", async () => {
    const seen: string[] = [];
    const { url, told } = await listening([offer16], { maxFrameBytes: 1024 }, seen);
    const ws = new WebSocket(`${url}/CP1`, ["ocpp1.6"], { perMessageDeflate: true });
    later(() => ws.terminate());
    const code = new Promise<number>((resolve) => ws.on("close", resolve));
    await new Promise((resolve) => ws.on("open", resolve));
    expect(ws.extensions).toContain("permessage-deflate");
    await until(() => told.some(({ type }) => type === "session-opened"));
    // 64 KiB of spaces, which deflate to far less than the bound: only
    // inflating it shows it is beyond.
    const text = " ".repeat(65_536);
    expect(deflateRawSync(text).length).toBeLessThan(1024);
    ws.send(text);
    expect(await code).toBe(1009);
    await until(() => told.at(-1)?.type === "connection-closed");
    // No text reached the core: ws stops inflating at the bound.
    expect(seen).toStrictEqual(["oversized"]);
    expect(told.map(({ type }) => type)).toStrictEqual([
      "connection-opened",
      "session-opened",
      "limit",
      "session-ended",
      "connection-closed",
    ]);
    expect(told[2]).toMatchObject({ bound: "frame-bytes" });
    expect(told[4]).toMatchObject({ code: 1009, initiator: "limit" });
  });

  it("answers 404 to an invalid identity, before any upgrade", async () => {
    const { url, told } = await listening([offer201]);
    const answer = await rawUpgrade(url, "/ocpp/a%3Ab?token=secret", {
      "Sec-WebSocket-Protocol": "ocpp2.0.1",
    });
    expect(answer.status).toBe(404);
    expect(answer.headers).not.toHaveProperty("www-authenticate");
    expect(told).toMatchObject([
      { type: "handshake-rejected", failure: { kind: "identity", reason: "malformed" } },
    ]);
    expect(JSON.stringify(told)).not.toContain("secret");
  });

  it("answers 503 beyond the connections it takes", async () => {
    const { url } = await listening([offer16], { maxConnections: 0 });
    const answer = await rawUpgrade(url, "/CP1", { "Sec-WebSocket-Protocol": "ocpp1.6" });
    expect(answer.status).toBe(503);
    expect(answer.headers).not.toHaveProperty("www-authenticate");
  });

  it("answers 409 to a duplicate identity it refuses, without WWW-Authenticate", async () => {
    const csms = createCsms({ offers: [offer16] });
    const { server, url } = await loopback();
    const listener = listenWebSocket(csms, {
      server,
      limits: { pingIntervalMs: 0 },
      duplicates: "refuse",
    });
    later(() => close(listener));
    const ws = new WebSocket(`${url}/CP1`, ["ocpp1.6"], { perMessageDeflate: false });
    later(() => ws.terminate());
    await new Promise((resolve) => ws.once("open", resolve));
    const answer = await rawUpgrade(url, "/CP1", { "Sec-WebSocket-Protocol": "ocpp1.6" });
    expect(answer.status).toBe(409);
    expect(answer.headers).not.toHaveProperty("www-authenticate");
  });

  it("terminates a replacement beyond the frames it keeps while the first never closes", async () => {
    const { url, told } = await listening([offer16], { maxKeptFrames: 3 });
    // Never answers the close of the replacement.
    await rawSocket(url, "/CP1", { "Sec-WebSocket-Protocol": "ocpp1.6" });
    await until(() => told.some(({ type }) => type === "session-opened"));
    const ws = new WebSocket(`${url}/CP1`, ["ocpp1.6"], { perMessageDeflate: false });
    later(() => ws.terminate());
    const closed = new Promise<number>((resolve) => ws.once("close", resolve));
    await new Promise((resolve) => ws.once("open", resolve));
    for (let index = 0; index < 4; index += 1) ws.send("[2]");
    // Terminated: no close frame reaches the station.
    expect(await closed).toBe(1006);
    expect(told.filter(({ type }) => type === "handshake-rejected")).toMatchObject([
      { failure: { kind: "limit", bound: "kept" }, identity: "CP1" },
    ]);
    expect(told.filter(({ type }) => type === "limit")).toMatchObject([{ bound: "kept" }]);
  });

  it("refuses a frame beyond maxFrameBytes from its header, before buffering it", async () => {
    const seen: string[] = [];
    const { url, told } = await listening([offer16], { maxFrameBytes: 1024 }, seen);
    const socket = await rawSocket(url, "/CP1", { "Sec-WebSocket-Protocol": "ocpp1.6" });
    const received: number[] = [];
    socket.on("data", (data: Buffer) => received.push(...data));
    await until(() => told.some(({ type }) => type === "session-opened"));
    // A text frame of 2,048 spaces, masked with zeros, sent whole: the bridge
    // would refuse it too once read, so only `seen` tells that ws refused it.
    const header = [0x81, 0xfe, 0x08, 0x00, 0, 0, 0, 0];
    socket.write(Buffer.concat([Buffer.from(header), Buffer.alloc(2048, 0x20)]));
    await until(() => told.some(({ type }) => type === "limit"));
    expect(seen).toStrictEqual(["oversized"]);
    await until(() => told.at(-1)?.type === "connection-closed");
    expect(told.map(({ type }) => type)).toStrictEqual([
      "connection-opened",
      "session-opened",
      "limit",
      "session-ended",
      "connection-closed",
    ]);
    expect(told[2]).toMatchObject({ bound: "frame-bytes" });
    expect(told[3]).toMatchObject({ initiator: "limit" });
    expect(told[4]).toMatchObject({ code: 1009, initiator: "limit" });
    // The close frame the station reads: code 1009.
    expect(received.slice(0, 4)).toStrictEqual([0x88, 0x02, 0x03, 0xf1]);
  });

  it("ends a connection on a frame that ws refuses, which is no limit", async () => {
    const seen: string[] = [];
    const { url, told } = await listening([offer16], {}, seen);
    const socket = await rawSocket(url, "/CP1", { "Sec-WebSocket-Protocol": "ocpp1.6" });
    const received: number[] = [];
    // Drops the connection once the close frame of ws came.
    socket.on("data", (data: Buffer) => {
      received.push(...data);
      socket.destroy();
    });
    await until(() => told.some(({ type }) => type === "session-opened"));
    // Opcode 3 is reserved: ws errs, then closes with 1002.
    socket.write(Buffer.from([0x83, 0x80, 0, 0, 0, 0]));
    await until(() => told.at(-1)?.type === "connection-closed");
    // The adapter tells the code ws closed with; the end is this side's (#285).
    expect(seen).toStrictEqual(["error:1002"]);
    expect(told.map(({ type }) => type)).toStrictEqual([
      "connection-opened",
      "session-opened",
      "session-ended",
      "connection-closed",
    ]);
    expect(told[3]).toMatchObject({ code: 1002, clean: false, initiator: "local" });
    expect(received.slice(0, 4)).toStrictEqual([0x88, 0x02, 0x03, 0xea]);
  });

  it("keeps a connection whose station answers each ping", async () => {
    const seen: string[] = [];
    const { url, told } = await listening(
      [offer16],
      { pingIntervalMs: 20, pongTimeoutMs: 100 },
      seen,
    );
    const ws = new WebSocket(`${url}/CP1`, ["ocpp1.6"], { perMessageDeflate: false });
    later(() => ws.terminate());
    let pings = 0;
    ws.on("ping", () => (pings += 1));
    await new Promise((resolve) => ws.once("open", resolve));
    await until(() => seen.filter((event) => event === "pong").length >= 3);
    // Beyond the pong timeout.
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(pings).toBeGreaterThanOrEqual(3);
    expect(ws.readyState).toBe(WebSocket.OPEN);
    expect(told.map(({ type }) => type)).toStrictEqual(["connection-opened", "session-opened"]);
  });

  it("reads a header of the request whatever its case, and none when absent", async () => {
    const { server, url } = await loopback();
    const read: (string | undefined)[] = [];
    const stop = server.listen(
      (request) => {
        read.push(
          request.connection.header("Authorization"),
          request.connection.header("x-absent"),
        );
        request.refuse(404);
      },
      { maxFrameBytes: 1024 },
    );
    later(stop);
    const answer = await rawUpgrade(url, "/CP1", { Authorization: "Basic x" });
    expect(answer.status).toBe(404);
    expect(read).toStrictEqual(["Basic x", undefined]);
  });

  it("takes an error of the network socket of a request refused before ws saw it", async () => {
    const { url, http } = await listening([offer201]);
    const handled: boolean[] = [];
    // After the listener of the adapter, which refused the request: ws, which
    // listens to the errors of the sockets it upgrades, never saw it, and an
    // error that no one listens to would throw.
    http.on("upgrade", (_request, socket: Duplex) => {
      handled.push(socket.emit("error", new Error("reset")));
    });
    const answer = await rawUpgrade(url, "/ocpp/a%3Ab", { "Sec-WebSocket-Protocol": "ocpp2.0.1" });
    expect(answer.status).toBe(404);
    expect(handled).toStrictEqual([true]);
  });

  it("leaves a connection untouched by a duplicate that ws refuses after the core's checks", async () => {
    const { url, told } = await listening();
    const ws = new WebSocket(`${url}/CP1`, ["ocpp1.6"], { perMessageDeflate: false });
    later(() => ws.terminate());
    await new Promise((resolve) => ws.once("open", resolve));
    const answer = await rawUpgrade(url, "/CP1", {
      "Sec-WebSocket-Protocol": "ocpp1.6",
      "Sec-WebSocket-Version": "12",
    });
    expect(answer.status).toBe(400);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(ws.readyState).toBe(WebSocket.OPEN);
    expect(told.map(({ type }) => type)).toStrictEqual([
      "connection-opened",
      "session-opened",
      "handshake-rejected",
    ]);
    expect(told[2]).toMatchObject({ failure: { kind: "network" }, identity: "CP1" });
  });

  it("fails a handshake that ws refuses after the core's checks at once, and frees its slot", async () => {
    const { url, told } = await listening([offer16], {
      handshakeTimeoutMs: 60_000,
      maxPendingHandshakes: 1,
    });
    const answer = await rawUpgrade(url, "/CP1", {
      "Sec-WebSocket-Protocol": "ocpp1.6",
      "Sec-WebSocket-Version": "12",
    });
    expect(answer.status).toBe(400);
    await until(() => told.length > 0);
    expect(told).toMatchObject([
      { type: "handshake-rejected", failure: { kind: "network" }, identity: "CP1" },
    ]);
    const ws = new WebSocket(`${url}/CP1`, ["ocpp1.6"], { perMessageDeflate: false });
    later(() => ws.terminate());
    await new Promise((resolve) => ws.once("open", resolve));
    expect(ws.protocol).toBe("ocpp1.6");
  });

  it("opens a session that answers a CALL, inside its connection", async () => {
    const { url, told } = await listening();
    const ws = new WebSocket(`${url}/ocpp/CP1`, ["ocpp1.6"], { perMessageDeflate: false });
    later(() => ws.terminate());
    const answers: string[] = [];
    ws.on("message", (data) => answers.push(String(data)));
    await new Promise((resolve) => ws.once("open", resolve));
    ws.send('[2,"m1","Heartbeat",{}]');
    await until(() => answers.length > 0);
    expect(JSON.parse(answers[0] ?? "").slice(0, 2)).toStrictEqual([4, "m1"]);
    ws.close(1000);
    await until(() => told.at(-1)?.type === "connection-closed");
    const types = told.map(({ type }) => type);
    expect(types.slice(0, 2)).toStrictEqual(["connection-opened", "session-opened"]);
    expect(types.slice(-2)).toStrictEqual(["session-ended", "connection-closed"]);
    expect(told.at(-1)).toMatchObject({ code: 1000, clean: true, initiator: "peer" });
  });
});
