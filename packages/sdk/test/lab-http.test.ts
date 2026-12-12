// The HTTP Lab (#32): raw requests to an endpoint under test, and an endpoint
// that records what it is sent. Over a fake `fetch` for the outcomes a real
// server does not give on demand, and over a Node server on the loopback.
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

import { afterEach, describe, expect, it } from "vite-plus/test";

import {
  LAB_SOAP_CONTENT_TYPE,
  createLabHttpServer,
  readLabSoapAction,
  sendLabHttp,
} from "../src/lab/index.js";
import type { LabFetch, LabFetchInit, LabFetchResponse } from "../src/lab/index.js";
import { createVirtualTime } from "../src/testing/index.js";

const url = "http://127.0.0.1/ocpp";

/** A body stream that gives `chunks`, then ends. */
const stream = (chunks: Uint8Array[]) =>
  new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk);
      controller.close();
    },
  });

function fakeFetch(answer: (init: LabFetchInit) => Promise<LabFetchResponse> | LabFetchResponse) {
  const calls: { url: string; init: LabFetchInit }[] = [];
  const fetch: LabFetch = async (target, init) => {
    calls.push({ url: target, init });
    return answer(init);
  };
  return { fetch, calls };
}

const text = (value: string) => new TextEncoder().encode(value);

describe("sendLabHttp", () => {
  it("sends the body and the headers as given, the SOAP content type first", async () => {
    const { fetch, calls } = fakeFetch(() => ({
      status: 500,
      headers: [["Content-Type", "text/plain"]],
      body: stream([text("no"), text("pe")]),
    }));
    const result = await sendLabHttp({
      url,
      fetch,
      headers: [
        ["X-Repeat", "1"],
        ["X-Repeat", "2"],
      ],
      body: "<not-xml",
    });
    expect(calls[0]!.init.method).toBe("POST");
    expect(calls[0]!.init.redirect).toBe("manual");
    expect(calls[0]!.init.headers).toEqual([
      ["Content-Type", LAB_SOAP_CONTENT_TYPE],
      ["X-Repeat", "1"],
      ["X-Repeat", "2"],
    ]);
    expect(new TextDecoder().decode(calls[0]!.init.body)).toBe("<not-xml");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.request.text).toBe("<not-xml");
    expect(result.value.response.status).toBe(500);
    expect(result.value.response.text).toBe("nope");
    expect(result.value.response.headers).toEqual([["Content-Type", "text/plain"]]);
    expect(Object.isFrozen(result.value.response)).toBe(true);
  });

  it("sends bytes that are no UTF-8 byte for byte, and no content type when told", async () => {
    const { fetch, calls } = fakeFetch(() => ({ status: 200, headers: [], body: null }));
    const bytes = new Uint8Array([0x3c, 0xff, 0xfe]);
    const result = await sendLabHttp({ url, fetch, body: bytes, contentType: null });
    expect(calls[0]!.init.headers).toEqual([]);
    expect([...calls[0]!.init.body!]).toEqual([0x3c, 0xff, 0xfe]);
    expect(result.ok && [...result.value.request.bytes()]).toEqual([0x3c, 0xff, 0xfe]);
    expect(result.ok && result.value.request.text).toBe("<��");
    // A copy: changing it changes nothing captured.
    if (result.ok) result.value.request.bytes()[0] = 0;
    expect(result.ok && result.value.request.bytes()[0]).toBe(0x3c);
  });

  it("refuses a body read past its bound rather than answer with part of it", async () => {
    const { fetch } = fakeFetch(() => ({
      status: 200,
      headers: [],
      body: stream([text("12345"), text("6")]),
    }));
    const result = await sendLabHttp({ url, fetch, maxResponseBytes: 5 });
    expect(result).toEqual({
      ok: false,
      error: { kind: "response-too-large", status: 200, headers: [] },
    });
    const exact = fakeFetch(() => ({ status: 200, headers: [], body: stream([text("12345")]) }));
    expect((await sendLabHttp({ url, fetch: exact.fetch, maxResponseBytes: 5 })).ok).toBe(true);
  });

  it("times out on its scheduler, even when the fetch ignores its signal", async () => {
    const time = createVirtualTime();
    const { fetch } = fakeFetch(() => new Promise(() => {}));
    const pending = sendLabHttp({
      url,
      fetch,
      timeoutMs: 100,
      clock: time.clock,
      scheduler: time.scheduler,
    });
    await time.advance(100);
    expect(await pending).toEqual({ ok: false, error: { kind: "timeout" } });
  });

  it("times out while the body is read", async () => {
    const time = createVirtualTime();
    const { fetch } = fakeFetch(() => ({
      status: 200,
      headers: [],
      body: new ReadableStream<Uint8Array>(),
    }));
    const pending = sendLabHttp({
      url,
      fetch,
      timeoutMs: 50,
      clock: time.clock,
      scheduler: time.scheduler,
    });
    await time.advance(50);
    expect(await pending).toEqual({ ok: false, error: { kind: "timeout" } });
  });

  it("tells an abort and a network failure apart", async () => {
    const controller = new AbortController();
    const hanging = fakeFetch(() => new Promise(() => {}));
    const pending = sendLabHttp({ url, fetch: hanging.fetch, signal: controller.signal });
    controller.abort();
    expect(await pending).toEqual({ ok: false, error: { kind: "aborted" } });
    expect(await sendLabHttp({ url, fetch: hanging.fetch, signal: controller.signal })).toEqual({
      ok: false,
      error: { kind: "aborted" },
    });
    const cause = new Error("refused");
    const failing = fakeFetch(() => Promise.reject(cause));
    expect(await sendLabHttp({ url, fetch: failing.fetch })).toEqual({
      ok: false,
      error: { kind: "network", cause },
    });
  });

  it("throws on a malformed option before any I/O", async () => {
    const { fetch, calls } = fakeFetch(() => ({ status: 200, headers: [], body: null }));
    for (const options of [
      { url: 7 },
      { url, method: "" },
      { url, headers: [["a"]] },
      { url, headers: [["a", 1]] },
      { url, body: 7 },
      { url, contentType: 7 },
      { url, timeoutMs: 0 },
      { url, maxResponseBytes: 1.5 },
    ]) {
      await expect(sendLabHttp({ fetch, ...options } as never)).rejects.toThrow(TypeError);
    }
    expect(calls).toEqual([]);
  });
});

describe("readLabSoapAction", () => {
  it("reads the action of SOAP 1.2, then of SOAP 1.1, from the headers only", () => {
    expect(
      readLabSoapAction([["content-type", 'application/soap+xml;charset=utf-8; ACTION="/Boot"']]),
    ).toBe("/Boot");
    expect(readLabSoapAction([["Content-Type", "application/soap+xml; action=/Heartbeat"]])).toBe(
      "/Heartbeat",
    );
    expect(
      readLabSoapAction([
        ["Content-Type", "text/xml"],
        ["SOAPAction", '"urn:Authorize"'],
      ]),
    ).toBe("urn:Authorize");
    expect(readLabSoapAction([["Content-Type", "application/soap+xml; charset=utf-8"]])).toBe(
      undefined,
    );
    expect(readLabSoapAction([])).toBe(undefined);
  });
});

describe("createLabHttpServer", () => {
  const incoming = (body = "<x/>", headers: [string, string][] = []) => ({
    method: "POST",
    url: "/ocpp",
    headers: [["Content-Type", "application/soap+xml; action=/Boot"], ...headers] as [
      string,
      string,
    ][],
    body: text(body),
  });

  it("answers 202 by default and records the request and the answer", async () => {
    const server = createLabHttpServer();
    const answer = await server.handle(incoming("<broken"));
    expect(answer.status).toBe(202);
    const [request, sent] = server.captured();
    expect(request).toMatchObject({
      sequence: 1,
      direction: "received",
      method: "POST",
      url: "/ocpp",
      text: "<broken",
      action: "/Boot",
    });
    expect(request).not.toHaveProperty("refused");
    expect(sent).toMatchObject({ sequence: 2, direction: "sent", answers: 1, status: 202 });
    expect(Object.isFrozen(request)).toBe(true);
  });

  it("answers what onRequest says, and gives next the request", async () => {
    const server = createLabHttpServer({
      onRequest: async (request) => ({
        status: 200,
        headers: [["Content-Type", "application/soap+xml"]],
        body: `<echo>${request.text}</echo>`,
      }),
    });
    const waiting = server.next({
      timeoutMs: 1000,
      match: (request) => request.action === "/Boot",
    });
    const answer = await server.handle(incoming("a"));
    expect(new TextDecoder().decode(answer.body)).toBe("<echo>a</echo>");
    const next = await waiting;
    expect(next.ok && next.value.text).toBe("a");
  });

  it("answers 500 and reports an onRequest that throws, rejects or answers nonsense", async () => {
    const errors: unknown[] = [];
    let mode = 0;
    const server = createLabHttpServer({
      onRequest: () => {
        mode += 1;
        if (mode === 1) throw new Error("thrown");
        if (mode === 2) return Promise.reject(new Error("rejected"));
        if (mode === 3) return { status: 99 };
        return { status: 200, headers: [["a"]] } as never;
      },
      onError: (error) => void errors.push(error),
    });
    for (let index = 0; index < 4; index += 1) {
      expect((await server.handle(incoming())).status).toBe(500);
    }
    expect(errors.map((error) => (error as Error).message)).toEqual([
      "thrown",
      "rejected",
      "onRequest must answer a LabHttpAnswer",
      "onRequest must answer a LabHttpAnswer",
    ]);
  });

  it("answers 413 past maxRequestBytes and records the refusal", async () => {
    const server = createLabHttpServer({ maxRequestBytes: 3, onRequest: () => ({ status: 200 }) });
    expect((await server.handle(incoming("1234"))).status).toBe(413);
    expect(server.captured()[0]).toMatchObject({ refused: "too-large", text: "" });
    expect((await server.handle(incoming("123"))).status).toBe(200);
  });

  it("never reports silence over a request that came", async () => {
    const time = createVirtualTime();
    const server = createLabHttpServer({ clock: time.clock, scheduler: time.scheduler });
    const silence = server.expectSilence({ timeoutMs: 100 });
    await server.handle(incoming());
    const result = await silence;
    expect(result.ok).toBe(false);
    expect(!result.ok && result.error.kind).toBe("request");

    const quiet = server.expectSilence({ timeoutMs: 100 });
    await time.advance(100);
    expect(await quiet).toEqual({ ok: true, value: undefined });

    const stopped = server.expectSilence({ timeoutMs: 100 });
    server.stop();
    expect(await stopped).toEqual({
      ok: false,
      error: { kind: "ended", ended: { kind: "stopped" } },
    });
    expect((await server.handle(incoming())).status).toBe(503);
    expect(server.captured()).toHaveLength(2);
  });

  it("fails a wait whose request was evicted", async () => {
    const server = createLabHttpServer({ limits: { maxCapturedFrames: 2 } });
    await server.handle(incoming());
    await server.handle(incoming());
    const result = await server.next({ timeoutMs: 10, after: 0 });
    expect(result).toEqual({ ok: false, error: { kind: "capture-overflow", receivedThrough: 1 } });
    expect(server.lost()).toMatchObject({ sent: 1, received: 1 });
  });

  it("records a request whose body never arrived whole, and answers nothing", async () => {
    const time = createVirtualTime();
    const lab = createLabHttpServer({ clock: time.clock, scheduler: time.scheduler });
    const silence = lab.expectSilence({ timeoutMs: 100 });
    const writes: unknown[] = [];
    lab.listener(
      {
        method: "POST",
        url: "/ocpp",
        rawHeaders: ["Content-Type", "application/soap+xml; action=/Boot"],
        async *[Symbol.asyncIterator]() {
          yield "<Envelope";
          throw new Error("aborted");
        },
      },
      { writeHead: (...args) => writes.push(args), end: () => writes.push("end") },
    );
    const result = await silence;
    expect(!result.ok && result.error.kind === "request" && result.error.request).toMatchObject({
      refused: "incomplete",
      action: "/Boot",
    });
    expect(writes).toEqual([]);
  });

  it("throws on a malformed option", () => {
    expect(() => createLabHttpServer({ onRequest: 7 as never })).toThrow(TypeError);
    expect(() => createLabHttpServer({ onError: 7 as never })).toThrow(TypeError);
    expect(() => createLabHttpServer({ maxRequestBytes: 0 })).toThrow(TypeError);
    expect(() => createLabHttpServer({ limits: { maxCapturedFrames: 0 } })).toThrow(TypeError);
  });
});

describe("the HTTP Lab over a Node server on the loopback", () => {
  const servers: ReturnType<typeof createServer>[] = [];
  afterEach(async () => {
    await Promise.all(servers.splice(0).map((server) => new Promise((done) => server.close(done))));
  });

  async function serve(lab: ReturnType<typeof createLabHttpServer>) {
    const server = createServer(lab.listener);
    servers.push(server);
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}/ocpp?x=1`;
  }

  it("carries a raw SOAP exchange both ways", async () => {
    const lab = createLabHttpServer({
      onRequest: () => ({
        status: 200,
        headers: [
          ["Content-Type", "application/soap+xml"],
          ["X-Lab", "yes"],
        ],
        body: "<Envelope><unclosed>",
      }),
    });
    const target = await serve(lab);
    const result = await sendLabHttp({
      url: target,
      contentType: 'application/soap+xml; charset=utf-8; action="/BootNotification"',
      headers: [["X-Station", "CP1"]],
      body: "<Envelope>&undefined;</Envelope>",
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.response.status).toBe(200);
    expect(result.value.response.text).toBe("<Envelope><unclosed>");
    expect(result.value.response.headers).toContainEqual(["x-lab", "yes"]);
    const [request] = lab.captured();
    expect(request).toMatchObject({
      method: "POST",
      url: "/ocpp?x=1",
      action: "/BootNotification",
      text: "<Envelope>&undefined;</Envelope>",
    });
    expect(request!.direction === "received" && request!.headers).toContainEqual([
      "X-Station",
      "CP1",
    ]);
  });

  it("answers 413 to a body past its bound", async () => {
    const lab = createLabHttpServer({ maxRequestBytes: 8 });
    const target = await serve(lab);
    const result = await sendLabHttp({ url: target, body: "0123456789" });
    expect(result.ok && result.value.response.status).toBe(413);
    expect(lab.captured()[0]).toMatchObject({ refused: "too-large" });
  });
});
