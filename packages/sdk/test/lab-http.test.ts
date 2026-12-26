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
    expect(result.value.request.text()).toBe("<not-xml");
    expect(result.value.response.status).toBe(500);
    expect(result.value.response.text()).toBe("nope");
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
    expect(result.ok && result.value.request.text()).toBe("<��");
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

describe("the times of the HTTP Lab", () => {
  it("are the monotonic and the wall-clock ones of its clock", async () => {
    const { clock, scheduler, advance } = createVirtualTime();
    await advance(2000);
    const times = { at: 2000, timestamp: "1970-01-01T00:00:02.000Z" };
    const fetch: LabFetch = async () => new Response("ok");
    const sent = await sendLabHttp({ url: "http://127.0.0.1/", fetch, clock, scheduler });
    expect(sent.ok && [sent.value.request, sent.value.response]).toMatchObject([times, times]);
    const server = createLabHttpServer({ clock, scheduler });
    await server.handle({ method: "POST", url: "/", headers: [], body: new Uint8Array() });
    expect(server.captured()).toMatchObject([times, times]);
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
      kind: "request",
      state: "complete",
      action: "/Boot",
    });
    expect(request?.kind === "request" && request.text()).toBe("<broken");
    expect(request).not.toHaveProperty("head");
    expect(sent).toMatchObject({ sequence: 2, direction: "sent", answers: 1, status: 202 });
    expect(Object.isFrozen(request)).toBe(true);
  });

  it("answers what onRequest says, and gives next the request", async () => {
    const server = createLabHttpServer({
      onRequest: async (request) => ({
        status: 200,
        headers: [["Content-Type", "application/soap+xml"]],
        body: `<echo>${request.text()}</echo>`,
      }),
    });
    const waiting = server.next({
      timeoutMs: 1000,
      match: (request) => request.action === "/Boot",
    });
    const answer = await server.handle(incoming("a"));
    expect(new TextDecoder().decode(answer.body)).toBe("<echo>a</echo>");
    const next = await waiting;
    expect(next.ok && next.value.text()).toBe("a");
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
    expect(server.captured()[0]).toMatchObject({ kind: "request", state: "too-large" });
    expect((await server.handle(incoming("123"))).status).toBe(200);
  });

  it("refuses a body past maxRequestBytes without reading or copying it", async () => {
    const server = createLabHttpServer({ maxRequestBytes: 3 });
    let read = 0;
    const body = new Proxy(new Uint8Array(1024), {
      get(target, key) {
        if (key === Symbol.iterator || (typeof key === "string" && /^\d+$/.test(key))) read += 1;
        const value: unknown = Reflect.get(target, key, target);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    expect((await server.handle({ ...incoming(), body })).status).toBe(413);
    expect(read).toBe(0);
    expect(server.captured()[0]).toMatchObject({ state: "too-large" });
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
    const held = await server.next({ after: 0, timeoutMs: 100 });
    expect(held.ok && held.value.kind).toBe("request");
    expect(await server.next({ timeoutMs: 100 })).toEqual({
      ok: false,
      error: { kind: "ended", ended: { kind: "stopped" } },
    });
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
    // The head broke the silence; the request that never completed follows it.
    expect(!result.ok && result.error.kind === "request" && result.error.entry).toMatchObject({
      sequence: 1,
      kind: "head",
      action: "/Boot",
    });
    await new Promise((done) => setTimeout(done, 0));
    expect(lab.captured()[1]).toMatchObject({ kind: "request", state: "incomplete", head: 1 });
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
    expect(result.value.response.text()).toBe("<Envelope><unclosed>");
    expect(result.value.response.headers).toContainEqual(["x-lab", "yes"]);
    const [head, request] = lab.captured();
    expect(head).toMatchObject({ sequence: 1, kind: "head", action: "/BootNotification" });
    expect(request).toMatchObject({
      kind: "request",
      state: "complete",
      head: 1,
      method: "POST",
      url: "/ocpp?x=1",
      action: "/BootNotification",
    });
    expect(request?.kind === "request" && request.text()).toBe("<Envelope>&undefined;</Envelope>");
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
    expect(lab.captured()[1]).toMatchObject({ kind: "request", state: "too-large", head: 1 });
  });
});

describe("the HTTP Lab never reports what it did not see", () => {
  it("breaks a silence on a request whose body is still arriving", async () => {
    const time = createVirtualTime();
    const lab = createLabHttpServer({ clock: time.clock, scheduler: time.scheduler });
    const silence = lab.expectSilence({ timeoutMs: 100 });
    let finish!: () => void;
    const finished = new Promise<void>((done) => (finish = done));
    lab.listener(
      {
        method: "POST",
        url: "/ocpp",
        rawHeaders: [],
        async *[Symbol.asyncIterator]() {
          yield "<Envelope>";
          await finished;
        },
      },
      { writeHead: () => {}, end: () => {} },
    );
    // The body has not ended: only the head is there, and it is enough.
    const result = await silence;
    expect(!result.ok && result.error.kind === "request" && result.error.entry.kind).toBe("head");
    // `next` waits for the request itself, not its head.
    const next = lab.next({ timeoutMs: 100, after: 0 });
    finish();
    const request = await next;
    expect(request.ok && request.value).toMatchObject({ state: "complete", head: 1 });
  });

  it("matches a silence on what a head and a request share", async () => {
    const time = createVirtualTime();
    const lab = createLabHttpServer({ clock: time.clock, scheduler: time.scheduler });
    const other = lab.expectSilence({ timeoutMs: 100, match: (entry) => entry.action === "/Boot" });
    await lab.handle({
      method: "POST",
      url: "/",
      headers: [["SOAPAction", "/Heartbeat"]],
      body: new Uint8Array(),
    });
    await time.advance(100);
    expect(await other).toEqual({ ok: true, value: undefined });
  });
});

describe("the HTTP Lab copies every body it keeps", () => {
  it("is not changed by a Buffer given to handle, nor by what bytes() returns", async () => {
    const lab = createLabHttpServer({
      onRequest: (request) => ({ status: 200, body: request.bytes() }),
    });
    const given = Buffer.from("<a/>");
    const answered = await lab.handle({ method: "POST", url: "/", headers: [], body: given });
    given.fill(0x21);
    answered.body.fill(0x21);
    const [request, answer] = lab.captured();
    expect(request?.kind === "request" && request.text()).toBe("<a/>");
    expect(answer?.kind === "answer" && answer.text()).toBe("<a/>");
    const read = request?.kind === "request" ? request.bytes() : new Uint8Array();
    expect(Buffer.isBuffer(read)).toBe(false);
    read.fill(0x21);
    expect(request?.kind === "request" && request.text()).toBe("<a/>");
  });

  it("is not changed by a chunk the runtime reuses", async () => {
    const lab = createLabHttpServer();
    const chunk = Buffer.from("<a/>");
    lab.listener(
      {
        method: "POST",
        url: "/",
        rawHeaders: [],
        async *[Symbol.asyncIterator]() {
          yield chunk;
          chunk.fill(0x21);
        },
      },
      { writeHead: () => {}, end: () => {} },
    );
    const request = await lab.next({ timeoutMs: 1000 });
    expect(request.ok && request.value.text()).toBe("<a/>");
  });

  it("sends and keeps a copy of a Buffer body", async () => {
    const given = Buffer.from("<a/>");
    const { fetch, calls } = fakeFetch(() => ({ status: 200, headers: [], body: null }));
    const pending = sendLabHttp({ url, fetch, body: given });
    given.fill(0x21);
    const result = await pending;
    expect(new TextDecoder().decode(calls[0]!.init.body)).toBe("<a/>");
    expect(result.ok && result.value.request.text()).toBe("<a/>");
  });
});

describe("the HTTP Lab's capture budget", () => {
  it("counts the method, the target and the headers in UTF-8", async () => {
    // "é" is one UTF-16 unit and two UTF-8 bytes.
    const lab = createLabHttpServer({ limits: { maxCapturedBytes: 100 } });
    await lab.handle({
      method: "POST",
      url: "/" + "x".repeat(40),
      headers: [],
      body: new Uint8Array(),
    });
    await lab.handle({
      method: "POST",
      url: "/",
      headers: [["X", "é".repeat(30)]],
      body: new Uint8Array(),
    });
    // 45 + 4 for the first request, 5 + 1 + 60 for the second, and 0 for each
    // answer: 115 bytes in all, past 100, so the first request goes.
    expect(lab.lost()).toMatchObject({ received: 1, receivedThrough: 1 });
    // The same counted in UTF-16 units, 85, would have kept it.
  });

  it("loses a request larger than the whole budget, URL included", async () => {
    const lab = createLabHttpServer({ limits: { maxCapturedBytes: 64 } });
    await lab.handle({
      method: "GET",
      url: "/" + "x".repeat(100),
      headers: [],
      body: new Uint8Array(),
    });
    expect(lab.lost()).toMatchObject({ received: 1 });
    const next = await lab.next({ timeoutMs: 10, after: 0 });
    expect(!next.ok && next.error.kind).toBe("capture-overflow");
  });
});

describe("sendLabHttp releases every stream it stops reading", () => {
  /** A stream that gives `chunks` and then never ends, and tells when it is cancelled. */
  function tracked(chunks: Uint8Array[] = []) {
    const state = { cancelled: false };
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const chunk of chunks) controller.enqueue(chunk);
      },
      cancel() {
        state.cancelled = true;
      },
    });
    return { stream, state };
  }

  it("cancels the body and releases its lock after a timeout", async () => {
    const time = createVirtualTime();
    const { stream, state } = tracked([text("a")]);
    const { fetch } = fakeFetch(() => ({ status: 200, headers: [], body: stream }));
    const pending = sendLabHttp({
      url,
      fetch,
      timeoutMs: 50,
      clock: time.clock,
      scheduler: time.scheduler,
    });
    await time.advance(50);
    expect(await pending).toEqual({ ok: false, error: { kind: "timeout" } });
    expect(state.cancelled).toBe(true);
    expect(stream.locked).toBe(false);
  });

  it("cancels the body and releases its lock after an abort", async () => {
    const controller = new AbortController();
    const { stream, state } = tracked();
    const { fetch } = fakeFetch(() => ({ status: 200, headers: [], body: stream }));
    const pending = sendLabHttp({ url, fetch, signal: controller.signal });
    await new Promise((done) => setTimeout(done, 0));
    controller.abort();
    expect(await pending).toEqual({ ok: false, error: { kind: "aborted" } });
    expect(state.cancelled).toBe(true);
    expect(stream.locked).toBe(false);
  });

  it("cancels the body and releases its lock past the size bound", async () => {
    const { stream, state } = tracked([text("12345"), text("6")]);
    const { fetch } = fakeFetch(() => ({ status: 200, headers: [], body: stream }));
    const result = await sendLabHttp({ url, fetch, maxResponseBytes: 5 });
    expect(!result.ok && result.error.kind).toBe("response-too-large");
    expect(state.cancelled).toBe(true);
    expect(stream.locked).toBe(false);
  });

  it("releases the lock of a body read whole", async () => {
    const body = stream([text("ok")]);
    const { fetch } = fakeFetch(() => ({ status: 200, headers: [], body }));
    expect((await sendLabHttp({ url, fetch })).ok).toBe(true);
    expect(body.locked).toBe(false);
  });

  it("cancels the body of an answer that arrives after the timeout", async () => {
    const time = createVirtualTime();
    const { stream, state } = tracked();
    let answer!: (response: LabFetchResponse) => void;
    const { fetch } = fakeFetch(() => new Promise((resolve) => (answer = resolve)));
    const pending = sendLabHttp({
      url,
      fetch,
      timeoutMs: 50,
      clock: time.clock,
      scheduler: time.scheduler,
    });
    await time.advance(50);
    expect(await pending).toEqual({ ok: false, error: { kind: "timeout" } });
    answer({ status: 200, headers: [], body: stream });
    await new Promise((done) => setTimeout(done, 0));
    expect(state.cancelled).toBe(true);
  });

  it("reads many small chunks into one buffer", async () => {
    const chunks = Array.from({ length: 5000 }, () => text("a"));
    const { fetch } = fakeFetch(() => ({ status: 200, headers: [], body: stream(chunks) }));
    const result = await sendLabHttp({ url, fetch });
    expect(result.ok && result.value.response.text()).toBe("a".repeat(5000));
  });
});

describe("the HTTP Lab's SOAP action and handlers", () => {
  it("reads a quoted action holding a semicolon or an escape", () => {
    expect(
      readLabSoapAction([
        ["Content-Type", 'application/soap+xml; action="urn:a;b"; charset=utf-8'],
      ]),
    ).toBe("urn:a;b");
    expect(readLabSoapAction([["Content-Type", 'application/soap+xml; action="a\\"b"']])).toBe(
      'a"b',
    );
    expect(
      readLabSoapAction([
        ["Content-Type", 'application/soap+xml; charset="x;action=wrong"; action=/Right'],
      ]),
    ).toBe("/Right");
    // An unterminated quote stops the reading: no action is made up from it.
    expect(readLabSoapAction([["Content-Type", 'application/soap+xml; action="/Boot']])).toBe(
      undefined,
    );
    expect(readLabSoapAction([["SOAPAction", '"urn:\\"q\\""']])).toBe('urn:"q"');
  });

  it("keeps a rejection of onError to itself", async () => {
    const lab = createLabHttpServer({
      onRequest: () => {
        throw new Error("thrown");
      },
      onError: () => Promise.reject(new Error("onError rejected")),
    });
    expect(
      (await lab.handle({ method: "POST", url: "/", headers: [], body: new Uint8Array() })).status,
    ).toBe(500);
    // An unhandled rejection would fail this file.
    await new Promise((done) => setTimeout(done, 10));
  });

  it("records and answers a request that started before stop", async () => {
    const lab = createLabHttpServer();
    let finish!: () => void;
    const finished = new Promise<void>((done) => (finish = done));
    const statuses: number[] = [];
    lab.listener(
      {
        method: "POST",
        url: "/",
        rawHeaders: [],
        async *[Symbol.asyncIterator]() {
          await finished;
          yield "<a/>";
        },
      },
      { writeHead: (status) => void statuses.push(status), end: () => {} },
    );
    lab.stop();
    finish();
    await new Promise((done) => setTimeout(done, 0));
    expect(statuses).toEqual([202]);
    expect(lab.captured().map((entry) => entry.kind)).toEqual(["head", "request", "answer"]);
  });
});

describe("the HTTP Lab's edges", () => {
  it("counts every UTF-8 width in the capture budget", async () => {
    // 2 + 3 + 4 bytes, a lone high surrogate inside (3) and at the end (3).
    const value = "é€😀\ud800a\ud800";
    const size = 4 + 1 + 1 + (2 + 3 + 4 + 3 + 1 + 3);
    const request = {
      method: "POST",
      url: "/",
      headers: [["X", value]] as [string, string][],
      body: new Uint8Array(),
    };
    const fits = createLabHttpServer({ limits: { maxCapturedBytes: size } });
    await fits.handle(request);
    expect(fits.lost().received).toBe(0);
    const over = createLabHttpServer({ limits: { maxCapturedBytes: size - 1 } });
    await over.handle(request);
    expect(over.lost().received).toBe(1);
  });

  it("reads no action from malformed parameters, and the first of two", () => {
    const action = (type: string) => readLabSoapAction([["Content-Type", type]]);
    expect(action("application/soap+xml; charset")).toBe(undefined);
    expect(action("application/soap+xml; =x; action=/A")).toBe(undefined);
    expect(action('application/soap+xml; action="/A"x')).toBe(undefined);
    expect(action("application/soap+xml; action=/A; action=/B")).toBe("/A");
    expect(action("application/soap+xml;\taction=/A;")).toBe("/A");
  });

  it("fails network on a chunk that is no bytes, a failing stream or failing headers", async () => {
    const strings = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue("text" as never);
      },
    });
    const chunk = await sendLabHttp({
      url,
      fetch: async () => ({ status: 200, headers: [], body: strings }),
    });
    expect(!chunk.ok && chunk.error.kind).toBe("network");
    const cause = new Error("reset");
    const failing = new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.error(cause);
      },
    });
    const stream = await sendLabHttp({
      url,
      fetch: async () => ({ status: 200, headers: [], body: failing }),
    });
    expect(stream).toEqual({ ok: false, error: { kind: "network", cause } });
    const headers = await sendLabHttp({
      url,
      fetch: async () => ({
        status: 200,
        headers: {
          [Symbol.iterator]: () => {
            throw cause;
          },
        },
        body: null,
      }),
    });
    expect(headers).toEqual({ ok: false, error: { kind: "network", cause } });
  });

  it("fails network on a fetch that throws, and refuses one that is no function", async () => {
    const cause = new Error("sync");
    const thrown = await sendLabHttp({
      url,
      fetch: () => {
        throw cause;
      },
    });
    expect(thrown).toEqual({ ok: false, error: { kind: "network", cause } });
    await expect(sendLabHttp({ url, fetch: 7 as never })).rejects.toThrow(TypeError);
  });

  it("ends at once on an abort raised while the fetch is called or the headers read", async () => {
    const during = new AbortController();
    const inFetch = await sendLabHttp({
      url,
      signal: during.signal,
      fetch: () => {
        during.abort();
        return new Promise(() => {});
      },
    });
    expect(inFetch).toEqual({ ok: false, error: { kind: "aborted" } });
    const later = new AbortController();
    const body = new ReadableStream<Uint8Array>();
    const inHeaders = await sendLabHttp({
      url,
      signal: later.signal,
      fetch: async () => ({
        status: 200,
        get headers() {
          later.abort();
          return [];
        },
        body,
      }),
    });
    expect(inHeaders).toEqual({ ok: false, error: { kind: "aborted" } });
  });

  it("refuses what handle is not given, answers 503 once stopped, and reads a bare request", async () => {
    const lab = createLabHttpServer();
    await expect(lab.handle({} as never)).rejects.toThrow(TypeError);
    lab.listener(
      { rawHeaders: ["Lone"], async *[Symbol.asyncIterator]() {} },
      { writeHead: () => {}, end: () => {} },
    );
    const bare = await lab.next({ timeoutMs: 1000 });
    expect(bare.ok && bare.value).toMatchObject({ method: "", url: "", headers: [] });
    lab.stop();
    const statuses: number[] = [];
    lab.listener(
      { rawHeaders: [], async *[Symbol.asyncIterator]() {} },
      { writeHead: (status) => void statuses.push(status), end: () => {} },
    );
    expect(statuses).toEqual([503]);
  });

  it("keeps the answer when the runtime fails to write it", async () => {
    const lab = createLabHttpServer();
    lab.listener(
      { rawHeaders: [], async *[Symbol.asyncIterator]() {} },
      {
        writeHead: () => {
          throw new Error("gone");
        },
        end: () => {},
      },
    );
    await new Promise((done) => setTimeout(done, 0));
    expect(lab.captured().map((entry) => entry.kind)).toEqual(["head", "request", "answer"]);
  });
});
