// The CSMS of OCPP 1.6S (ADR 0019): the five steps of a request, the callback
// address and its SSRF rules, the sessions and their expiry.
import { defineSoapOffer } from "../src/offer.js";
import { describe, expect, it } from "vite-plus/test";
import { call, onCall, onEvent } from "@open-ocpp-stack/ocpp-ts/rpc";
import type { EndpointEvent } from "@open-ocpp-stack/ocpp-ts/rpc";
import { expectNoSecret } from "../../sdk/test/secret-leaks.js";
import { createVirtualTime } from "../../sdk/src/testing/index.js";
import type { SoapFetch, SoapFetchInit, SoapFetchResponse } from "../src/channel.js";
import {
  WSA_ADDRESSING_FAULT_ACTION,
  WSA_NAMESPACE,
  cxfFaultAction,
  decodeSoap,
  encodeSoapRequest,
  encodeSoapResponse,
  soapContentType,
} from "../src/index.js";
import type { SoapMessage } from "../src/index.js";
import { callbackAllowlist, createSoapCsms } from "../src/transport.js";
import type { CallbackRefusedEvent, SoapCsmsOptions, SoapHttpRequest } from "../src/transport.js";
import { dialect } from "../src/v16.js";

const soap16 = defineSoapOffer();
const boot = { chargePointVendor: "Example", chargePointModel: "A" } as const;
const accepted = {
  status: "Accepted",
  currentTime: "2026-01-01T00:00:00Z",
  interval: 600,
} as const;
const STATION = "https://cp1.example/ocpp";
const BOOT = dialect.services.csms.operations.BootNotification!.request.action;
const HEARTBEAT = dialect.services.csms.operations.Heartbeat!.request.action;

const flush = async (): Promise<void> => {
  for (let turn = 0; turn < 5; turn += 1) await new Promise((resolve) => setTimeout(resolve, 0));
};

let ids = 0;
/** The text of a station's request. */
function envelope(
  options: {
    action?: "BootNotification" | "Heartbeat";
    identity?: string;
    from?: string | undefined;
    messageId?: string;
    replyTo?: string;
    faultTo?: string;
  } = {},
) {
  const action = options.action ?? "BootNotification";
  ids += 1;
  const written = encodeSoapRequest(dialect, {
    sender: "station",
    action,
    chargeBoxIdentity: options.identity ?? "CP1",
    payload: (action === "BootNotification" ? boot : {}) as never,
    addressing: {
      to: "https://csms.example/ocpp",
      messageId:
        options.messageId ?? `urn:uuid:00000000-0000-4000-8000-${String(ids).padStart(12, "0")}`,
      ...("from" in options
        ? options.from === undefined
          ? {}
          : { from: options.from }
        : { from: STATION }),
      ...(options.replyTo !== undefined && { replyTo: options.replyTo }),
      ...(options.faultTo !== undefined && { faultTo: options.faultTo }),
    },
  });
  if (!written.ok) throw new Error("not encoded");
  return {
    text: written.value,
    contentType: soapContentType(dialect.services.csms.operations[action]!.request.action),
  };
}

function httpRequest(
  body: string | Uint8Array,
  options: { method?: string; headers?: Record<string, string>; signal?: AbortSignal } = {},
): SoapHttpRequest & { readonly read: () => boolean } {
  const bytes = typeof body === "string" ? new TextEncoder().encode(body) : body;
  let pulled = false;
  const headers = new Map(
    Object.entries({ "content-type": soapContentType(BOOT), ...options.headers }).map(
      ([name, value]) => [name.toLowerCase(), value],
    ),
  );
  return {
    method: options.method ?? "POST",
    headers: { get: (name) => headers.get(name.toLowerCase()) ?? null },
    body: new ReadableStream(
      {
        pull(controller) {
          pulled = true;
          controller.enqueue(bytes);
          controller.close();
        },
      },
      { highWaterMark: 0 },
    ),
    ...(options.signal && { signal: options.signal }),
    read: () => pulled,
  };
}

const post = (
  message: { text: string; contentType: string },
  headers: Record<string, string> = {},
) => httpRequest(message.text, { headers: { "content-type": message.contentType, ...headers } });

const read = (body: string) => {
  const decoded = decodeSoap(dialect, body, { role: "station" });
  if (!decoded.ok) throw new Error(decoded.error.reason);
  return decoded.value;
};

type CsmsSession = Parameters<
  NonNullable<SoapCsmsOptions<readonly [typeof soap16]>["onSession"]>
>[0];

interface Sent {
  readonly url: string;
  readonly init: SoapFetchInit;
}

/** A CSMS whose stations the test plays, and whose callbacks it answers. */
function csms(overrides: Partial<SoapCsmsOptions<readonly [typeof soap16]>> = {}) {
  const time = createVirtualTime();
  const sent: Sent[] = [];
  const answers: ((sent: Sent) => SoapFetchResponse)[] = [];
  const fetch: SoapFetch = (url, init) => {
    const entry = { url, init };
    sent.push(entry);
    const answer = answers.shift();
    if (answer === undefined) {
      return new Promise((_, reject) =>
        init.signal.addEventListener("abort", () => reject(init.signal.reason)),
      );
    }
    return Promise.resolve(answer(entry));
  };
  const refused: CallbackRefusedEvent[] = [];
  const sessions: CsmsSession[] = [];
  const policy: [string, string][] = [];
  const server = createSoapCsms({
    offers: [soap16],
    clock: time.clock,
    scheduler: time.scheduler,
    authenticate: (request) =>
      request.headers.get("authorization") === "Basic ok" ? { station: "CP1" } : undefined,
    authorizeIdentity: (principal, identity) =>
      (principal as { station: string }).station === identity,
    acceptCallback: (identity, url) => {
      policy.push([identity, url]);
      return callbackAllowlist(["https://cp1.example"])(identity, url);
    },
    callbackHeaders: () => ({ authorization: "Basic callback" }),
    onCallbackRefused: (event) => void refused.push(event),
    onSession: (session) => {
      sessions.push(session);
      onCall(session, "BootNotification", () => accepted);
      onCall(session, "Heartbeat", () => ({ currentTime: "2026-01-01T00:00:00Z" }));
    },
    fetch,
    ...overrides,
  });
  const events: EndpointEvent[] = [];
  for (const type of ["logical-connection-opened", "logical-connection-closed"] as const) {
    onEvent(server.endpoint, type, (event) => void events.push(event));
  }

  const auth = { authorization: "Basic ok" };
  return { time, server, sent, answers, refused, policy, events, sessions, auth };
}

const resetReply = ({ init }: Sent) => {
  const request = decodeSoap(dialect, init.body, { role: "station" });
  const relatesTo = (request as { value: Extract<SoapMessage, { kind: "request" }> }).value
    .addressing.messageId;
  const body = encodeSoapResponse(dialect, {
    requester: "csms",
    action: "Reset",
    payload: { status: "Accepted" },
    addressing: { relatesTo },
  });
  if (!body.ok) throw new Error("not encoded");
  const bytes = new TextEncoder().encode(body.value);
  const type = soapContentType(dialect.services.station.operations.Reset!.response.action);
  return {
    status: 200,
    headers: { get: (name: string) => (name.toLowerCase() === "content-type" ? type : null) },
    body: new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(bytes);
        controller.close();
      },
    }),
  } satisfies SoapFetchResponse;
};

describe("a request to the SOAP CSMS", () => {
  it("is answered by the session of its identity, which calls back its accepted address", async () => {
    const { server, sent, answers, events, sessions, auth } = csms();
    const answer = await server.handle(post(envelope(), auth));
    expect(answer.status).toBe(200);
    expect(read(answer.body)).toMatchObject({ kind: "response", payload: accepted });
    expect(events.map(({ type }) => type)).toEqual(["logical-connection-opened"]);
    expect(server.sessions()).toEqual(["CP1"]);
    // A second request reaches the same session: a reboot does not recreate it.
    expect((await server.handle(post(envelope(), auth))).status).toBe(200);
    expect(sessions).toHaveLength(1);
    answers.push(resetReply);
    const reset = await call(sessions[0]!, "Reset", { type: "Soft" });
    expect(reset).toEqual({ ok: true, value: { status: "Accepted" } });
    expect(sent[0]!.url).toBe(STATION);
    // The callback's own credentials, never what the station sent.
    expect(sent[0]!.init.headers.authorization).toBe("Basic callback");
  });

  it.each([
    ["GET", 405],
    ["PUT", 405],
  ])("refuses %s with %i, unread", async (method, status) => {
    const { server, auth } = csms();
    const request = httpRequest(envelope().text, { method, headers: auth });
    const answer = await server.handle(request);
    expect(answer.status).toBe(status);
    expect(answer.headers.allow).toBe("POST");
    expect(request.read()).toBe(false);
  });

  it("authenticates before any byte of the body is read", async () => {
    let seen = false;
    const { server } = csms({
      authenticate: (request) => {
        seen = (request as ReturnType<typeof httpRequest>).read();
        return undefined;
      },
    });
    const request = post(envelope());
    expect((await server.handle(request)).status).toBe(401);
    expect(seen).toBe(false);
    expect(request.read()).toBe(false);
    expect(server.sessions()).toEqual([]);
  });

  it("answers 401 with the host's challenge, and imposes none", async () => {
    const challenged = csms({ unauthorizedHeaders: { "www-authenticate": 'Bearer realm="ocpp"' } });
    const answer = await challenged.server.handle(post(envelope()));
    expect(answer).toMatchObject({
      status: 401,
      headers: { "www-authenticate": 'Bearer realm="ocpp"' },
    });
    const { server } = csms();
    expect((await server.handle(post(envelope()))).headers).toEqual({});
  });

  it("answers 500 when authenticate throws, and 415 to a body that is no SOAP", async () => {
    const failing = csms({
      authenticate: () => {
        throw new Error("down");
      },
    });
    expect((await failing.server.handle(post(envelope()))).status).toBe(500);
    const { server, auth } = csms();
    const html = httpRequest(envelope().text, { headers: { ...auth, "content-type": "text/xml" } });
    expect((await server.handle(html)).status).toBe(415);
  });

  it("refuses a body past its bound, declared or read, with 413 and no envelope", async () => {
    const { server, auth } = csms({ soap: { maxBytes: 300 } });
    const declared = post(envelope(), { ...auth, "content-length": "301" });
    expect((await server.handle(declared)).status).toBe(413);
    expect(declared.read()).toBe(false);
    const streamed = await server.handle(post(envelope(), auth));
    expect(streamed).toMatchObject({ status: 413, body: "" });
    expect(server.sessions()).toEqual([]);
  });

  it("refuses a body that is not UTF-8, and one that cannot be read", async () => {
    const { server, auth } = csms();
    const bad = httpRequest(new Uint8Array([0x3c, 0xff, 0x3e]), {
      headers: { ...auth, "content-type": soapContentType(BOOT) },
    });
    expect((await server.handle(bad)).status).toBe(400);
    const broken: SoapHttpRequest = {
      ...post(envelope(), auth),
      body: new ReadableStream({
        pull(controller) {
          controller.error(new Error("reset"));
        },
      }),
    };
    expect((await server.handle(broken)).status).toBe(500);
  });

  it("answers an unknown action with ActionNotSupported, its ProblemAction and its RelatesTo", async () => {
    const { server, auth } = csms();
    const { text } = envelope({ messageId: "urn:uuid:aa" });
    const unknown = text
      .replace(BOOT, "urn:example:Unknown")
      .replace(/bootNotificationRequest/g, "unknownRequest");
    const answer = await server.handle(
      httpRequest(unknown, {
        headers: { ...auth, "content-type": soapContentType("urn:example:Unknown") },
      }),
    );
    expect(answer.status).toBe(400);
    expect(answer.headers["content-type"]).toBe(soapContentType(WSA_ADDRESSING_FAULT_ACTION));
    expect(answer.body).toContain("<a:ProblemAction><a:Action>urn:example:Unknown</a:Action>");
    expect(read(answer.body)).toMatchObject({
      kind: "fault",
      addressing: {
        action: WSA_ADDRESSING_FAULT_ACTION,
        relatesTo: "urn:uuid:aa",
        messageId: expect.stringMatching(/^urn:uuid:[0-9a-f-]{36}$/),
        to: "http://www.w3.org/2005/08/addressing/anonymous",
      },
      fault: {
        code: "Sender",
        subcodes: [{ namespace: WSA_NAMESPACE, local: "ActionNotSupported" }],
        detail: true,
      },
    });
  });

  it.each([
    ["a known action with its body", BOOT, "bootNotificationRequest", 200, undefined],
    [
      "an unknown action with an unknown body",
      "urn:example:Unknown",
      "unknownRequest",
      400,
      "ActionNotSupported",
    ],
    [
      "an unknown action with a known body",
      "urn:example:Unknown",
      "bootNotificationRequest",
      400,
      "ActionNotSupported",
    ],
    [
      "a known action with another operation's body",
      HEARTBEAT,
      "bootNotificationRequest",
      400,
      undefined,
    ],
  ])("answers %s as the matrix says", async (_, action, element, status, subcode) => {
    const { server, auth } = csms();
    const text = envelope()
      .text.replace(BOOT, action)
      .replace(/bootNotificationRequest/g, element);
    const answer = await server.handle(
      httpRequest(text, { headers: { ...auth, "content-type": soapContentType(action) } }),
    );
    expect(answer.status).toBe(status);
    if (status === 200) return;
    const fault = read(answer.body) as Extract<SoapMessage, { kind: "fault" }>;
    expect(fault.fault.code).toBe("Sender");
    // An action-mismatch is a Sender Fault of its own, never ActionNotSupported.
    expect(fault.fault.subcodes?.[0]?.local).toBe(subcode);
  });

  it("refuses a response, a mismatched Content-Type action and a malformed envelope", async () => {
    const { server, auth } = csms();
    const response = encodeSoapResponse(dialect, {
      requester: "csms",
      action: "Reset",
      payload: { status: "Accepted" },
      addressing: { relatesTo: "urn:uuid:1" },
    });
    expect(
      (await server.handle(httpRequest((response as { value: string }).value, { headers: auth })))
        .status,
    ).toBe(400);
    const mismatched = httpRequest(envelope().text, {
      headers: { ...auth, "content-type": soapContentType("/Heartbeat") },
    });
    expect((await server.handle(mismatched)).status).toBe(400);
    expect((await server.handle(httpRequest("<x/>", { headers: auth }))).status).toBe(400);
    expect(server.sessions()).toEqual([]);
  });

  it("refuses an identity the principal may not act for with 403: no session, no callback policy", async () => {
    const { server, auth, policy, events } = csms();
    const answer = await server.handle(post(envelope({ identity: "CP2" }), auth));
    expect(answer).toMatchObject({ status: 403, body: "" });
    expect(policy).toEqual([]);
    expect(events).toEqual([]);
    const throwing = csms({
      authorizeIdentity: () => {
        throw new Error("down");
      },
    });
    expect((await throwing.server.handle(post(envelope(), throwing.auth))).status).toBe(403);
  });

  it("refuses a new identity past maxSessions with 503", async () => {
    const { server, auth } = csms({
      soap: { maxSessions: 1 },
      authorizeIdentity: () => true,
    });
    expect((await server.handle(post(envelope({ identity: "CP1" }), auth))).status).toBe(200);
    const refused = await server.handle(post(envelope({ identity: "CP2", from: undefined }), auth));
    expect(refused).toMatchObject({ status: 503, body: "" });
    expect((await server.handle(post(envelope({ identity: "CP1" }), auth))).status).toBe(200);
    expect(server.sessions()).toEqual(["CP1"]);
  });

  it("keeps identities case-sensitive", async () => {
    const { server, auth } = csms({ authorizeIdentity: () => true });
    await server.handle(post(envelope({ identity: "CP1" }), auth));
    await server.handle(post(envelope({ identity: "cp1", from: undefined }), auth));
    expect(server.sessions()).toEqual(["CP1", "cp1"]);
  });
});

describe("the callback address", () => {
  it.each([
    ["https://evil.example/ocpp", "policy"],
    ["http://cp1.example/ocpp", "scheme"],
    ["https://user:pw@cp1.example/ocpp", "malformed"],
    ["https://cp1.example/ocpp#x", "malformed"],
  ])("refuses %s as %s: told without the address, and never called", async (from, reason) => {
    const { server, auth, refused, sessions, sent } = csms();
    expect((await server.handle(post(envelope({ from }), auth))).status).toBe(200);
    expect(refused).toEqual([{ identity: "CP1", reason }]);
    expect(JSON.stringify(refused)).not.toContain("example");
    const reset = await call(sessions[0]!, "Reset", { type: "Soft" });
    expect(reset).toMatchObject({ ok: false, error: { kind: "transport" } });
    expect(sent).toEqual([]);
  });

  it("is normalized before the policy sees it", async () => {
    const { server, auth, policy } = csms();
    await server.handle(post(envelope({ from: "https://CP1.example:443/a/../ocpp" }), auth));
    expect(policy).toEqual([["CP1", "https://cp1.example/ocpp"]]);
  });

  it("is replaced by an accepted change, disabled by a refused one, and enabled again", async () => {
    const { server, auth, sessions, sent, answers, refused } = csms();
    await server.handle(post(envelope(), auth));
    await server.handle(post(envelope({ from: "https://cp1.example/v2" }), auth));
    answers.push(resetReply);
    await call(sessions[0]!, "Reset", { type: "Soft" });
    expect(sent.at(-1)!.url).toBe("https://cp1.example/v2");
    // Fail closed: a refused address leaves no callback, not the old one.
    await server.handle(post(envelope({ from: "https://evil.example/" }), auth));
    expect(refused).toEqual([{ identity: "CP1", reason: "policy" }]);
    const disabled = await call(sessions[0]!, "Reset", { type: "Soft" });
    expect(disabled).toMatchObject({ ok: false, error: { kind: "transport" } });
    expect(sent).toHaveLength(1);
    // A request without From changes nothing: still disabled.
    await server.handle(post(envelope({ from: undefined }), auth));
    expect((await call(sessions[0]!, "Reset", { type: "Soft" })).ok).toBe(false);
    expect(sent).toHaveLength(1);
    // An accepted address enables it again.
    await server.handle(post(envelope({ from: "https://cp1.example/v3" }), auth));
    answers.push(resetReply);
    expect((await call(sessions[0]!, "Reset", { type: "Soft" })).ok).toBe(true);
    expect(sent.at(-1)!.url).toBe("https://cp1.example/v3");
    // And without From, an accepted one is kept.
    await server.handle(post(envelope({ from: undefined }), auth));
    answers.push(resetReply);
    expect((await call(sessions[0]!, "Reset", { type: "Soft" })).ok).toBe(true);
    expect(sent.at(-1)!.url).toBe("https://cp1.example/v3");
  });

  it("is never set by a validation older than its session", async () => {
    const releases: ((accepted: boolean) => void)[] = [];
    const { server, auth, sessions, sent } = csms({
      acceptCallback: () => new Promise<boolean>((resolve) => releases.push(resolve)),
    });
    // A validation starts, its session is closed, and a new one replaces it.
    const stale = server.handle(post(envelope({ from: "https://cp1.example/old" }), auth));
    await flush();
    const first = server.handle(post(envelope({ from: "https://cp1.example/first" }), auth));
    await flush();
    releases[1]!(true);
    expect((await first).status).toBe(200);
    server.close("CP1");
    const second = server.handle(post(envelope({ from: undefined }), auth));
    expect((await second).status).toBe(200);
    expect(sessions).toHaveLength(2);
    // The old verdict lands on the replacement: it may not give it a callback.
    releases[0]!(true);
    await stale;
    const reset = await call(sessions[1]!, "Reset", { type: "Soft" });
    expect(reset).toMatchObject({ ok: false, error: { kind: "transport" } });
    expect(sent).toEqual([]);
  });

  it("is not touched by a request aborted while its address was being validated", async () => {
    let release!: (accepted: boolean) => void;
    const gate = { wait: false };
    const { server, auth, sessions, sent, answers, events } = csms({
      acceptCallback: (_identity, url) =>
        gate.wait ? new Promise<boolean>((resolve) => (release = resolve)) : url.includes("cp1"),
    });
    // With no session yet: an abort creates none.
    gate.wait = true;
    const aborting = new AbortController();
    const first = server.handle(
      httpRequest(envelope().text, { headers: auth, signal: aborting.signal }),
    );
    await flush();
    aborting.abort();
    release(true);
    expect((await first).status).toBe(500);
    expect(server.sessions()).toEqual([]);
    expect(events).toEqual([]);
    // With a session: an aborted change leaves the accepted address.
    gate.wait = false;
    await server.handle(post(envelope(), auth));
    gate.wait = true;
    const again = new AbortController();
    const change = server.handle(
      httpRequest(envelope({ from: "https://cp1.example/v2" }).text, {
        headers: auth,
        signal: again.signal,
      }),
    );
    await flush();
    again.abort();
    release(true);
    expect((await change).status).toBe(500);
    answers.push(resetReply);
    await call(sessions[0]!, "Reset", { type: "Soft" });
    expect(sent.at(-1)!.url).toBe(STATION);
  });

  it("is not validated for a request aborted while its identity was being authorized", async () => {
    let release!: (authorized: boolean) => void;
    const { server, auth, policy, events } = csms({
      authorizeIdentity: () => new Promise<boolean>((resolve) => (release = resolve)),
    });
    const aborting = new AbortController();
    const answer = server.handle(
      httpRequest(envelope().text, { headers: auth, signal: aborting.signal }),
    );
    await flush();
    aborting.abort();
    release(true);
    expect((await answer).status).toBe(500);
    expect(policy).toEqual([]);
    expect(events).toEqual([]);
  });

  it("is untouched by a request refused for a non-anonymous ReplyTo or FaultTo", async () => {
    const { server, auth, sessions, sent, answers, policy } = csms();
    await server.handle(post(envelope(), auth));
    for (const header of [
      { replyTo: "https://evil.example/reply" },
      { faultTo: "https://evil.example/fault" },
    ]) {
      const answer = await server.handle(
        post(envelope({ from: "https://cp1.example/v2", ...header }), auth),
      );
      expect(answer.status).toBe(400);
      expect(read(answer.body)).toMatchObject({
        kind: "fault",
        fault: {
          code: "Sender",
          subcodes: [
            { namespace: WSA_NAMESPACE, local: "InvalidAddressingHeader" },
            { namespace: WSA_NAMESPACE, local: "OnlyAnonymousAddressSupported" },
          ],
        },
      });
    }
    expect(policy).toEqual([["CP1", STATION]]);
    answers.push(resetReply);
    await call(sessions[0]!, "Reset", { type: "Soft" });
    expect(sent.at(-1)!.url).toBe(STATION);
  });

  it("applies verdicts in the order their validations started, whatever order they end in", async () => {
    const releases: ((accepted: boolean) => void)[] = [];
    const { server, auth, sessions, sent, answers } = csms({
      acceptCallback: () => new Promise<boolean>((resolve) => releases.push(resolve)),
    });
    const older = server.handle(post(envelope({ from: "https://cp1.example/old" }), auth));
    await flush();
    const newer = server.handle(post(envelope({ from: "https://cp1.example/new" }), auth));
    await flush();
    releases[1]!(true);
    await newer;
    releases[0]!(true);
    await older;
    answers.push(resetReply);
    await call(sessions[0]!, "Reset", { type: "Soft" });
    expect(sent[0]!.url).toBe("https://cp1.example/new");
  });

  it("is refused when the policy throws, or says anything but true", async () => {
    const throwing = csms({
      acceptCallback: () => {
        throw new Error("down");
      },
    });
    await throwing.server.handle(post(envelope(), throwing.auth));
    expect(throwing.refused).toEqual([{ identity: "CP1", reason: "failed" }]);
    const truthy = csms({ acceptCallback: () => 1 as never });
    await truthy.server.handle(post(envelope(), truthy.auth));
    expect(truthy.refused).toEqual([{ identity: "CP1", reason: "policy" }]);
    const listener = csms({
      onCallbackRefused: () => {
        throw new Error("listener");
      },
      acceptCallback: () => false,
    });
    expect((await listener.server.handle(post(envelope(), listener.auth))).status).toBe(200);
  });

  it("takes http only with allowInsecureHttp", async () => {
    const { server, auth, refused } = csms({
      allowInsecureHttp: true,
      acceptCallback: () => true,
    });
    await server.handle(post(envelope({ from: "http://cp1.example/" }), auth));
    expect(refused).toEqual([]);
  });

  it("never follows a redirect of a callback", async () => {
    const { server, auth, sessions, sent, answers } = csms();
    await server.handle(post(envelope(), auth));
    answers.push(() => ({
      status: 307,
      headers: { get: (name: string) => (name === "location" ? "https://evil.example/" : null) },
      body: null,
    }));
    const reset = await call(sessions[0]!, "Reset", { type: "Soft" });
    expect(reset).toMatchObject({ ok: false, error: { kind: "outcome-unknown" } });
    expect(sent).toHaveLength(1);
    expect(sent[0]!.init.redirect).toBe("manual");
  });
});

describe("a logical session of the SOAP CSMS", () => {
  it("expires after idleMs without activity, told as expired", async () => {
    const { server, auth, events, time } = csms();
    await server.handle(post(envelope({ action: "Heartbeat" }), auth));
    await time.advance(15 * 60_000 - 1);
    expect(server.sessions()).toEqual(["CP1"]);
    await time.advance(1);
    await flush();
    expect(server.sessions()).toEqual([]);
    expect(events.at(-1)).toMatchObject({
      type: "logical-connection-closed",
      initiator: "local",
      reason: "expired",
    });
  });

  it("lasts three heartbeat intervals of its last BootNotification answer, at least idleMs", async () => {
    const { server, auth, time } = csms();
    await server.handle(post(envelope(), auth));
    await time.advance(30 * 60_000 - 1);
    expect(server.sessions()).toEqual(["CP1"]);
    await time.advance(1);
    await flush();
    expect(server.sessions()).toEqual([]);
  });

  it("is kept by every exchange, and never expires while one is in progress", async () => {
    const { server, auth, time, sessions } = csms({ deadlines: { responseMs: null } });
    await server.handle(post(envelope({ action: "Heartbeat" }), auth));
    const pending = call(sessions[0]!, "Reset", { type: "Soft" });
    await flush();
    await time.advance(60 * 60_000);
    await flush();
    expect(server.sessions()).toEqual(["CP1"]);
    server.close("CP1");
    expect((await pending).ok).toBe(false);
    expect(server.sessions()).toEqual([]);
  });

  it("ends one identity, or all of them, after which every request gets 503", async () => {
    const { server, auth, events } = csms({ authorizeIdentity: () => true });
    await server.handle(post(envelope({ identity: "CP1" }), auth));
    await server.handle(post(envelope({ identity: "CP2", from: undefined }), auth));
    server.close("CP1");
    server.close("unknown");
    expect(server.sessions()).toEqual(["CP2"]);
    expect(events.at(-1)).toMatchObject({ type: "logical-connection-closed", reason: "closed" });
    server.close();
    expect(server.sessions()).toEqual([]);
    expect((await server.handle(post(envelope(), auth))).status).toBe(503);
  });
});

describe("the edges of the SOAP CSMS", () => {
  it("answers 503 to a request whose callback was being validated when it stopped", async () => {
    let release!: (accepted: boolean) => void;
    const { server, auth } = csms({
      acceptCallback: () => new Promise<boolean>((resolve) => (release = resolve)),
    });
    const answer = server.handle(post(envelope(), auth));
    await flush();
    server.close();
    release(true);
    expect((await answer).status).toBe(503);
    expect(server.sessions()).toEqual([]);
  });

  it("tells a refusal even when a newer verdict already applied", async () => {
    const releases: ((accepted: boolean) => void)[] = [];
    const { server, auth, refused } = csms({
      acceptCallback: () => new Promise<boolean>((resolve) => releases.push(resolve)),
    });
    const older = server.handle(post(envelope({ from: "https://cp1.example/old" }), auth));
    await flush();
    const newer = server.handle(post(envelope({ from: "https://cp1.example/new" }), auth));
    await flush();
    releases[1]!(true);
    await newer;
    releases[0]!(false);
    await older;
    expect(refused).toEqual([{ identity: "CP1", reason: "policy" }]);
  });

  it("answers a request whose session was closed while it waited", async () => {
    let release!: () => void;
    const { server, auth } = csms({
      onSession: (session) => {
        onCall(
          session,
          "Heartbeat",
          () =>
            new Promise((resolve) => {
              release = () => resolve({ currentTime: "2026-01-01T00:00:00Z" });
            }),
        );
      },
    });
    const answer = server.handle(post(envelope({ action: "Heartbeat" }), auth));
    await flush();
    server.close("CP1");
    release();
    expect((await answer).status).toBe(500);
  });

  it("keeps idleMs when a BootNotification answer gives no interval worth more", async () => {
    const { server, auth, time } = csms({
      onSession: (session) => {
        onCall(session, "BootNotification", () => ({ ...accepted, interval: 0 }));
      },
    });
    await server.handle(post(envelope(), auth));
    await time.advance(15 * 60_000);
    await flush();
    expect(server.sessions()).toEqual([]);
  });

  it("fails a callback as not transmitted for a header fetch would refuse, which nothing quotes", async () => {
    const { server, sessions, sent, auth } = csms({
      callbackHeaders: () => ({ authorization: "Basic SECRET\nx" }),
    });
    expect((await server.handle(post(envelope(), auth))).status).toBe(200);
    const outcome = await call(sessions[0]!, "Reset", { type: "Soft" });
    expect(outcome).toMatchObject({ ok: false, error: { kind: "transport" } });
    expect(sent).toEqual([]);
    expectNoSecret([outcome], ["SECRET"]);
  });

  it("calls back without headers when none are given, through the global fetch by default", async () => {
    const calls: [string, SoapFetchInit][] = [];
    const original = globalThis.fetch;
    globalThis.fetch = ((url: string, init: SoapFetchInit) => {
      calls.push([url, init]);
      return Promise.reject(new TypeError("offline"));
    }) as never;
    try {
      let opened!: CsmsSession;
      const server = createSoapCsms({
        offers: [soap16],
        authenticate: () => ({}),
        authorizeIdentity: () => true,
        acceptCallback: () => true,
        notTransmitted: () => true,
        soap: { requestMs: 1000 },
        onSession: (session) => {
          opened = session;
          onCall(session, "Heartbeat", () => ({ currentTime: "2026-01-01T00:00:00Z" }));
        },
      });
      expect((await server.handle(post(envelope({ action: "Heartbeat" })))).status).toBe(200);
      const reset = await call(opened, "Reset", { type: "Soft" });
      expect(reset).toMatchObject({ ok: false, error: { kind: "transport" } });
      expect(calls[0]![0]).toBe(STATION);
      expect(calls[0]![1].headers.authorization).toBeUndefined();
      server.close();
    } finally {
      globalThis.fetch = original;
    }
  });

  it.each([
    [
      "throws",
      () => {
        throw new Error("application");
      },
    ],
    ["rejects", () => Promise.reject(new Error("application"))],
  ])("ends and removes a session whose onSession %s", async (_, onSession) => {
    const { server, auth, events } = csms({ onSession });
    const answer = await server.handle(post(envelope(), auth));
    expect(answer.status).toBe(500);
    expect(read(answer.body)).toMatchObject({ kind: "fault", fault: { code: "Receiver" } });
    expect(server.sessions()).toEqual([]);
    expect(events.map(({ type }) => type)).toEqual([
      "logical-connection-opened",
      "logical-connection-closed",
    ]);
  });

  it("answers the requests waiting on an initialization that never ends, once the session ends", async () => {
    const { server, auth, time } = csms({ onSession: () => new Promise<void>(() => {}) });
    const closed = server.handle(post(envelope(), auth));
    await flush();
    server.close("CP1");
    const answer = await closed;
    expect(answer.status).toBe(500);
    expect(read(answer.body)).toMatchObject({ kind: "fault", fault: { code: "Receiver" } });
    expect(server.sessions()).toEqual([]);
    // Expiry ends it too: nothing waits past the session.
    const expiring = server.handle(post(envelope(), auth));
    await flush();
    await time.advance(15 * 60_000);
    await flush();
    expect((await expiring).status).toBe(500);
    expect(server.sessions()).toEqual([]);
  });

  it("lets a client gone stop waiting on the initialization, which goes on for the others", async () => {
    let release!: () => void;
    const { server, auth } = csms({
      onSession: async (session) => {
        await new Promise<void>((resolve) => (release = resolve));
        onCall(session, "Heartbeat", () => ({ currentTime: "2026-01-01T00:00:00Z" }));
      },
    });
    const aborting = new AbortController();
    const gone = server.handle(
      httpRequest(envelope({ action: "Heartbeat" }).text, {
        headers: { ...auth, "content-type": soapContentType(HEARTBEAT) },
        signal: aborting.signal,
      }),
    );
    const staying = server.handle(post(envelope({ action: "Heartbeat" }), auth));
    await flush();
    aborting.abort();
    const answer = await gone;
    expect(answer.status).toBe(500);
    expect(answer.body).toContain("Aborted");
    release();
    expect((await staying).status).toBe(200);
    expect(server.sessions()).toEqual(["CP1"]);
  });

  it("does not recreate a session closed while a request of its identity was validated", async () => {
    let release!: (accepted: boolean) => void;
    const gate = { wait: false };
    const { server, auth, events } = csms({
      acceptCallback: () =>
        gate.wait ? new Promise<boolean>((resolve) => (release = resolve)) : true,
    });
    await server.handle(post(envelope(), auth));
    gate.wait = true;
    const late = server.handle(post(envelope({ from: "https://cp1.example/v2" }), auth));
    await flush();
    server.close("CP1");
    release(true);
    expect((await late).status).toBe(503);
    expect(server.sessions()).toEqual([]);
    expect(events.map(({ type }) => type)).toEqual([
      "logical-connection-opened",
      "logical-connection-closed",
    ]);
    // A request that starts after the close opens a new session.
    gate.wait = false;
    expect((await server.handle(post(envelope(), auth))).status).toBe(200);
    expect(server.sessions()).toEqual(["CP1"]);
  });

  it("cleans up when the session cannot be opened, and opens it on a later request", async () => {
    const failing = { on: true };
    let id = 0;
    const { server, auth, events } = csms({
      ids: {
        next() {
          if (failing.on) throw new Error("ID generator failure");
          return `id-${(id += 1)}`;
        },
      },
    });
    expect((await server.handle(post(envelope(), auth))).status).toBe(500);
    expect(server.sessions()).toEqual([]);
    failing.on = false;
    expect((await server.handle(post(envelope(), auth))).status).toBe(200);
    expect(server.sessions()).toEqual(["CP1"]);
    expect(events.at(-1)).toMatchObject({ type: "logical-connection-opened" });
  });

  it("initializes a session once, asynchronously, before any of its requests is served", async () => {
    let release!: () => void;
    let initialized = 0;
    const served: string[] = [];
    const { server, auth } = csms({
      onSession: async (session) => {
        initialized += 1;
        await new Promise<void>((resolve) => (release = resolve));
        onCall(session, "BootNotification", () => (served.push("boot"), accepted));
        onCall(session, "Heartbeat", () => {
          served.push("heartbeat");
          return { currentTime: "2026-01-01T00:00:00Z" };
        });
      },
    });
    const boot = server.handle(post(envelope(), auth));
    const heartbeat = server.handle(post(envelope({ action: "Heartbeat" }), auth));
    await flush();
    expect(served).toEqual([]);
    release();
    expect((await boot).status).toBe(200);
    expect((await heartbeat).status).toBe(200);
    expect(initialized).toBe(1);
    expect(served.sort()).toEqual(["boot", "heartbeat"]);
  });

  it("does not expire early under a very long heartbeat interval", async () => {
    const days = 30 * 24 * 3600;
    const { server, auth, time } = csms({
      onSession: (session) => {
        onCall(session, "BootNotification", () => ({ ...accepted, interval: days }));
      },
    });
    await server.handle(post(envelope(), auth));
    // 2^31 ms is about 24.8 days: a raw setTimeout would fire at once.
    await time.advance(2 ** 31);
    await flush();
    expect(server.sessions()).toEqual(["CP1"]);
    await time.advance(3 * days * 1000 - 2 ** 31);
    await flush();
    expect(server.sessions()).toEqual([]);
  });
});

describe("createSoapCsms", () => {
  /** The Fault an Apache CXF station answers Reset with, on 500 (#341). */
  const cxfResetFault = ({ init }: Sent): SoapFetchResponse => {
    const request = decodeSoap(dialect, init.body, { role: "station" });
    const relatesTo = (request as { value: Extract<SoapMessage, { kind: "request" }> }).value
      .addressing.messageId;
    const bytes = new TextEncoder().encode(
      `<soap:Envelope xmlns:soap="http://www.w3.org/2003/05/soap-envelope"><soap:Header>` +
        `<Action xmlns="${WSA_NAMESPACE}">${cxfFaultAction(dialect.services.station, "Reset")}</Action>` +
        `<RelatesTo xmlns="${WSA_NAMESPACE}">${relatesTo}</RelatesTo></soap:Header>` +
        `<soap:Body><soap:Fault><soap:Code><soap:Value>soap:Sender</soap:Value></soap:Code>` +
        `<soap:Reason><soap:Text xml:lang="en">refused</soap:Text></soap:Reason>` +
        `</soap:Fault></soap:Body></soap:Envelope>`,
    );
    return {
      status: 500,
      headers: {
        get: (name: string) =>
          name.toLowerCase() === "content-type" ? "application/soap+xml" : null,
      },
      body: new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(bytes);
          controller.close();
        },
      }),
    };
  };

  it.each([
    ["refuses", {}, { kind: "invalid-response" }],
    [
      "with cxfFaults, reads",
      { soap: { cxfFaults: true } },
      {
        kind: "remote",
        code: "Sender",
        details: { subcodes: [], deviations: ["cxf-fault-action", "sender-on-500"] },
      },
    ],
  ])("%s the CXF Fault a station calls back answers", async (_, options, error) => {
    const { server, answers, sessions, auth } = csms(options);
    expect((await server.handle(post(envelope(), auth))).status).toBe(200);
    answers.push(cxfResetFault);
    const reset = await call(sessions[0]!, "Reset", { type: "Soft" });
    expect(reset).toMatchObject({ ok: false, error });
    server.close();
  });

  it.each(["authenticate", "authorizeIdentity", "acceptCallback"] as const)(
    "requires %s",
    (name) => {
      expect(() =>
        createSoapCsms({
          offers: [soap16],
          authenticate: () => ({}),
          authorizeIdentity: () => true,
          acceptCallback: () => true,
          [name]: undefined,
        } as never),
      ).toThrow(TypeError);
    },
  );

  it.each([
    [{ maxBytes: 0 }],
    [{ maxSessions: 1.5 }],
    [{ idleMs: -1 }],
    [{ requestMs: 0 }],
    [{ requestMs: Number.NaN }],
    [{ requestMs: Number.POSITIVE_INFINITY }],
    [{ cxfFaults: 1 as unknown as boolean }],
  ])("refuses the bounds %j", (soap) => {
    expect(() =>
      createSoapCsms({
        offers: [soap16],
        authenticate: () => ({}),
        authorizeIdentity: () => true,
        acceptCallback: () => true,
        soap,
      }),
    ).toThrow(TypeError);
  });
});
