// The CSMS of OCPP 1.6S (ADR 0019): the five steps of a request, the callback
// address and its SSRF rules, the sessions and their expiry.
import { describe, expect, it } from "vite-plus/test";
import { call, defineOffer, onCall, onEvent } from "@open-ocpp-stack/ocpp-ts/rpc";
import type { EndpointEvent } from "@open-ocpp-stack/ocpp-ts/rpc";
import { schemas } from "@open-ocpp-stack/ocpp-ts/validation/v16";
import { createVirtualTime } from "../../sdk/src/testing/index.js";
import type { SoapFetch, SoapFetchInit, SoapFetchResponse } from "../src/channel.js";
import {
  WSA_ADDRESSING_FAULT_ACTION,
  WSA_NAMESPACE,
  decodeSoap,
  encodeSoapRequest,
  encodeSoapResponse,
  soapContentType,
} from "../src/index.js";
import type { SoapMessage } from "../src/index.js";
import { callbackAllowlist, createSoapCsms } from "../src/transport.js";
import type { CallbackRefusedEvent, SoapCsmsOptions, SoapHttpRequest } from "../src/transport.js";
import { dialect } from "../src/v16.js";

const soap16 = defineOffer({ version: "1.6", binding: "soap", schemas });
const boot = { chargePointVendor: "Example", chargePointModel: "A" } as const;
const accepted = {
  status: "Accepted",
  currentTime: "2026-01-01T00:00:00Z",
  interval: 600,
} as const;
const STATION = "https://cp1.example/ocpp";
const BOOT = dialect.services.csms.operations.BootNotification!.request.action;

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

  it("refuses a body past its bound, declared or read, with a Sender Fault", async () => {
    const { server, auth } = csms({ soap: { maxBytes: 300 } });
    const declared = post(envelope(), { ...auth, "content-length": "301" });
    expect((await server.handle(declared)).status).toBe(400);
    expect(declared.read()).toBe(false);
    const streamed = await server.handle(post(envelope(), auth));
    expect(streamed.status).toBe(400);
    expect(read(streamed.body)).toMatchObject({ kind: "fault", fault: { code: "Sender" } });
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
      addressing: { action: WSA_ADDRESSING_FAULT_ACTION, relatesTo: "urn:uuid:aa" },
      fault: {
        code: "Sender",
        subcodes: [{ namespace: WSA_NAMESPACE, local: "ActionNotSupported" }],
        detail: true,
      },
    });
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

  it("refuses an identity the principal may not act for: no session, no callback policy", async () => {
    const { server, auth, policy, events } = csms();
    const answer = await server.handle(post(envelope({ identity: "CP2" }), auth));
    expect(answer.status).toBe(400);
    expect(read(answer.body)).toMatchObject({ kind: "fault", fault: { code: "Sender" } });
    expect(policy).toEqual([]);
    expect(events).toEqual([]);
    const throwing = csms({
      authorizeIdentity: () => {
        throw new Error("down");
      },
    });
    expect((await throwing.server.handle(post(envelope(), throwing.auth))).status).toBe(400);
  });

  it("refuses a new identity past maxSessions, with a Receiver Fault", async () => {
    const { server, auth } = csms({
      soap: { maxSessions: 1 },
      authorizeIdentity: () => true,
    });
    expect((await server.handle(post(envelope({ identity: "CP1" }), auth))).status).toBe(200);
    const refused = await server.handle(post(envelope({ identity: "CP2", from: undefined }), auth));
    expect(refused.status).toBe(500);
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

  it("is replaced by an accepted change, and kept on a refused one", async () => {
    const { server, auth, sessions, sent, answers, refused } = csms();
    await server.handle(post(envelope(), auth));
    await server.handle(post(envelope({ from: "https://cp1.example/v2" }), auth));
    answers.push(resetReply);
    await call(sessions[0]!, "Reset", { type: "Soft" });
    expect(sent.at(-1)!.url).toBe("https://cp1.example/v2");
    await server.handle(post(envelope({ from: "https://evil.example/" }), auth));
    expect(refused).toEqual([{ identity: "CP1", reason: "policy" }]);
    answers.push(resetReply);
    await call(sessions[0]!, "Reset", { type: "Soft" });
    expect(sent.at(-1)!.url).toBe("https://cp1.example/v2");
    // A request without From changes nothing.
    await server.handle(post(envelope({ from: undefined }), auth));
    answers.push(resetReply);
    await call(sessions[0]!, "Reset", { type: "Soft" });
    expect(sent.at(-1)!.url).toBe("https://cp1.example/v2");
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
      onSession: (session) =>
        onCall(
          session,
          "Heartbeat",
          () =>
            new Promise((resolve) => {
              release = () => resolve({ currentTime: "2026-01-01T00:00:00Z" });
            }),
        ),
    });
    const answer = server.handle(post(envelope({ action: "Heartbeat" }), auth));
    await flush();
    server.close("CP1");
    release();
    expect((await answer).status).toBe(500);
  });

  it("keeps idleMs when a BootNotification answer gives no interval worth more", async () => {
    const { server, auth, time } = csms({
      onSession: (session) =>
        onCall(session, "BootNotification", () => ({ ...accepted, interval: 0 })),
    });
    await server.handle(post(envelope(), auth));
    await time.advance(15 * 60_000);
    await flush();
    expect(server.sessions()).toEqual([]);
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

  it("goes on when onSession throws", async () => {
    const { server, auth } = csms({
      onSession: () => {
        throw new Error("application");
      },
    });
    expect((await server.handle(post(envelope(), auth))).status).toBe(500);
    expect(server.sessions()).toEqual(["CP1"]);
  });
});

describe("createSoapCsms", () => {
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

  it.each([[{ maxBytes: 0 }], [{ maxSessions: 1.5 }], [{ idleMs: -1 }]])(
    "refuses the bounds %j",
    (soap) => {
      expect(() =>
        createSoapCsms({
          offers: [soap16],
          authenticate: () => ({}),
          authorizeIdentity: () => true,
          acceptCallback: () => true,
          soap,
        }),
      ).toThrow(TypeError);
    },
  );
});
