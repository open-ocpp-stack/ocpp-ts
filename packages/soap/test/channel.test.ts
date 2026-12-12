// The channel of an OCPP-S logical session: mapping, HTTP correlation, Faults,
// deadlines and cancellation (ADR 0019).
import { afterEach, describe, expect, it } from "vite-plus/test";
import {
  NotTransmittedError,
  call,
  callError,
  defineOffer,
  onCall,
} from "@open-ocpp-stack/ocpp-ts/rpc";
import type { CallFailure } from "@open-ocpp-stack/ocpp-ts/rpc";
import { createSoapEndpoint, openLogicalSession } from "@open-ocpp-stack/ocpp-ts/rpc/transport";
import { schemas } from "@open-ocpp-stack/ocpp-ts/validation/v16";
import { createVirtualTime } from "../../sdk/src/testing/index.js";
import {
  checkSoapContentType,
  createSoapChannel,
  parseMediaType,
  soapMessageId,
} from "../src/channel.js";
import type {
  SoapChannel,
  SoapDestination,
  SoapFetch,
  SoapFetchInit,
  SoapFetchResponse,
} from "../src/channel.js";
import {
  WSA_ANONYMOUS,
  WSA_FAULT_ACTION,
  WSA_NAMESPACE,
  decodeSoap,
  encodeSoapFault,
  encodeSoapRequest,
  encodeSoapResponse,
  soapContentType,
} from "../src/index.js";
import type { SoapMessage } from "../src/index.js";
import { dialect } from "../src/v16.js";

const CSMS_URL = "https://csms.example/ocpp";
const STATION_URL = "https://station.example/ocpp";
const soap16 = defineOffer({ version: "1.6", binding: "soap", schemas });
const boot = { chargePointVendor: "Example", chargePointModel: "A" } as const;
const accepted = { status: "Accepted", currentTime: "2026-01-01T00:00:00Z", interval: 60 } as const;
const BOOT_RESPONSE = dialect.services.csms.operations.BootNotification!.response.action;
const UUID = "0f8fad5b-d9cb-469f-a165-70867728950e";

/** Settles what the fetches and the engine have in progress. */
const flush = async (): Promise<void> => {
  for (let turn = 0; turn < 5; turn += 1) await new Promise((resolve) => setTimeout(resolve, 0));
};

type Request = Extract<SoapMessage, { kind: "request" }>;

interface Sent {
  readonly url: string;
  readonly init: SoapFetchInit;
  readonly request: Request;
}

/** A fetch whose answers the test gives, one function per request. */
function scriptedFetch() {
  const sent: Sent[] = [];
  const answers: ((sent: Sent) => Promise<SoapFetchResponse> | SoapFetchResponse)[] = [];
  const fetch: SoapFetch = (url, init) => {
    const read = decodeSoap(dialect, init.body, { role: "csms" });
    if (!read.ok || read.value.kind !== "request") throw new Error("not a request");
    const entry = { url, init, request: read.value };
    sent.push(entry);
    const answer = answers.shift();
    if (answer === undefined) {
      // Pending until aborted, as a peer that never answers.
      return new Promise((_, reject) =>
        init.signal.addEventListener("abort", () => reject(init.signal.reason)),
      );
    }
    return Promise.resolve(answer(entry));
  };
  return { fetch, sent, answers };
}

function response(
  status: number,
  body: string,
  contentType: string | null = soapContentType(BOOT_RESPONSE),
  extra: Record<string, string> = {},
  stream = true,
): SoapFetchResponse {
  const headers = new Map<string, string>(Object.entries(extra));
  if (contentType !== null) headers.set("content-type", contentType);
  const bytes = typeof body === "string" ? new TextEncoder().encode(body) : body;
  return {
    status,
    headers: { get: (name) => headers.get(name.toLowerCase()) ?? null },
    body: stream
      ? new ReadableStream({
          start(controller) {
            controller.enqueue(bytes.slice(0, 10));
            controller.enqueue(bytes.slice(10));
            controller.close();
          },
        })
      : null,
    text: () => Promise.resolve(body),
  };
}

const bootReply = ({ request }: Sent, relatesTo = request.addressing.messageId) =>
  encodeSoapResponse(dialect, {
    requester: "station",
    action: "BootNotification",
    payload: accepted,
    addressing: { relatesTo },
  });

const ok = (value: { ok: boolean; value?: string }): string => {
  if (!value.ok || value.value === undefined) throw new Error("encoding failed");
  return value.value;
};

/** A station session on a channel whose CSMS the test scripts. */
function station(
  options: {
    destination?: () => SoapDestination | undefined;
    deadlines?: { responseMs?: number };
    maxBytes?: number;
  } = {},
) {
  const time = createVirtualTime();
  const script = scriptedFetch();
  const soap = createSoapChannel({
    dialect,
    role: "station",
    identity: "CP1",
    fetch: script.fetch,
    destination:
      options.destination ?? (() => ({ url: CSMS_URL, headers: { authorization: "Basic x" } })),
    from: STATION_URL,
    ...(options.maxBytes !== undefined && { limits: { maxBytes: options.maxBytes } }),
  });
  const endpoint = createSoapEndpoint("station", {
    offers: [soap16],
    clock: time.clock,
    scheduler: time.scheduler,
    ...(options.deadlines && { deadlines: options.deadlines }),
  });
  const { session } = openLogicalSession(endpoint, "station", {
    identity: "CP1",
    channel: soap.channel,
    initiator: () => "local",
    reason: () => "closed",
  });
  return { time, soap, session, ...script };
}

const invalid = (outcome: { ok: boolean; error?: CallFailure }) => {
  expect(outcome.ok).toBe(false);
  return (outcome.error as { kind: string; message?: string }).kind;
};

describe("a CALL of the channel", () => {
  it("is POSTed to its destination, with its headers, and settled by its response", async () => {
    const { session, sent, answers } = station();
    answers.push((entry) => response(200, ok(bootReply(entry))));
    const outcome = call(session, "BootNotification", boot);
    expect(await outcome).toEqual({ ok: true, value: accepted });
    const [{ url, init, request }] = sent as [Sent];
    expect(url).toBe(CSMS_URL);
    expect(init).toMatchObject({ method: "POST", redirect: "manual" });
    expect(init.headers).toEqual({
      authorization: "Basic x",
      "content-type": soapContentType(
        dialect.services.csms.operations.BootNotification!.request.action,
      ),
    });
    expect(request).toMatchObject({
      action: "BootNotification",
      chargeBoxIdentity: "CP1",
      payload: boot,
      addressing: { to: CSMS_URL, from: STATION_URL },
    });
    expect(request.addressing.messageId).toMatch(/^urn:/);
  });

  it("reads a response whose body is not a stream", async () => {
    const { session, answers } = station();
    answers.push((entry) =>
      response(200, ok(bootReply(entry)), soapContentType(BOOT_RESPONSE), {}, false),
    );
    expect(await call(session, "BootNotification", boot)).toEqual({ ok: true, value: accepted });
  });

  it("settles a correlated Fault as remote, with its code and subcodes", async () => {
    const { session, answers } = station();
    answers.push(({ request }) =>
      response(
        500,
        ok(
          encodeSoapFault({
            code: "Receiver",
            subcodes: [{ namespace: "urn:x", local: "Busy" }],
            reason: "busy",
            addressing: { relatesTo: request.addressing.messageId },
          }),
        ),
        soapContentType(WSA_FAULT_ACTION),
      ),
    );
    expect(await call(session, "BootNotification", boot)).toEqual({
      ok: false,
      error: {
        kind: "remote",
        code: "Receiver",
        description: "busy",
        details: { subcodes: [{ namespace: "urn:x", local: "Busy" }] },
      },
    });
  });

  const faultOf = (relatesTo: string) =>
    ok(encodeSoapFault({ code: "Sender", reason: "no", addressing: { relatesTo } }));

  const refusals: readonly [string, (entry: Sent) => SoapFetchResponse][] = [
    ["a redirect", () => response(302, "", null, { location: "https://elsewhere.example/" })],
    ["another RelatesTo", (entry) => response(200, ok(bootReply(entry, "urn:other")))],
    ["a body that is not SOAP", (entry) => response(200, ok(bootReply(entry)), "text/html")],
    ["no Content-Type", (entry) => response(200, ok(bootReply(entry)), null)],
    [
      "another Content-Type action",
      (entry) => response(200, ok(bootReply(entry)), soapContentType("urn:other")),
    ],
    [
      "a charset other than UTF-8",
      (entry) => response(200, ok(bootReply(entry)), "application/soap+xml; charset=iso-8859-1"),
    ],
    ["a response with HTTP 500", (entry) => response(500, ok(bootReply(entry)))],
    [
      "a Fault with HTTP 200",
      ({ request }) =>
        response(200, faultOf(request.addressing.messageId), soapContentType(WSA_FAULT_ACTION)),
    ],
    [
      "an uncorrelated Fault",
      () => response(400, faultOf("urn:other"), soapContentType(WSA_FAULT_ACTION)),
    ],
    [
      "a Fault without Action",
      ({ request }) =>
        response(
          400,
          faultOf(request.addressing.messageId).replace(/<a:Action[^>]*>[^<]*<\/a:Action>/, ""),
          "application/soap+xml",
        ),
    ],
    ["XML that is not an envelope", () => response(200, "<x/>")],
    [
      "a request",
      () =>
        response(
          200,
          ok(
            encodeSoapRequest(dialect, {
              sender: "csms",
              action: "Reset",
              chargeBoxIdentity: "CP1",
              payload: { type: "Soft" },
              addressing: { messageId: "urn:r", to: STATION_URL },
            }),
          ),
        ),
    ],
    [
      "the response of another action",
      ({ request }) =>
        response(
          200,
          ok(
            encodeSoapResponse(dialect, {
              requester: "station",
              action: "Heartbeat",
              payload: { currentTime: "2026-01-01T00:00:00Z" },
              addressing: { relatesTo: request.addressing.messageId },
            }),
          ),
          soapContentType(dialect.services.csms.operations.Heartbeat!.response.action),
        ),
    ],
    [
      "bytes that are not UTF-8",
      () => ({
        ...response(200, ""),
        body: new ReadableStream({
          start(controller) {
            controller.enqueue(new Uint8Array([0xc3, 0x28]));
            controller.close();
          },
        }),
      }),
    ],
    [
      "a declared length past the limit",
      () => response(200, "", null, { "content-length": "999999" }),
    ],
  ];

  it.each(refusals)("is an invalid response on %s", async (name, answer) => {
    const { session, answers } = station();
    answers.push(answer);
    const outcome = await call(session, "BootNotification", boot);
    expect(invalid(outcome)).toBe("invalid-response");
    // Refused by the channel, not left to the schema of the action.
    if (name === "the response of another action") {
      expect(outcome).toMatchObject({
        error: { message: "The response is not that of the request's action" },
      });
    }
  });

  it("reads a response within its limits", async () => {
    const { session, answers } = station({ maxBytes: 100_000 });
    answers.push((entry) => response(200, ok(bootReply(entry))));
    expect(await call(session, "BootNotification", boot)).toEqual({ ok: true, value: accepted });
  });

  it("stops reading a stream past its limit, even one whose cancel fails", async () => {
    const { session, answers } = station({ maxBytes: 4 });
    answers.push(() => ({
      ...response(200, ""),
      body: new ReadableStream({
        pull(controller) {
          controller.enqueue(new Uint8Array(8));
        },
        cancel() {
          throw new Error("cannot cancel");
        },
      }),
    }));
    expect(await call(session, "BootNotification", boot)).toMatchObject({
      ok: false,
      error: { kind: "invalid-response", message: "The response exceeds the byte limit" },
    });
  });

  it("refuses a body past its byte limit, streamed or not", async () => {
    for (const stream of [true, false]) {
      const { session, answers } = station({ maxBytes: 64 });
      answers.push((entry) =>
        response(200, ok(bootReply(entry)), soapContentType(BOOT_RESPONSE), {}, stream),
      );
      const outcome = await call(session, "BootNotification", boot);
      expect(outcome).toMatchObject({
        ok: false,
        error: { kind: "invalid-response", message: "The response exceeds the byte limit" },
      });
    }
  });

  it("fails as not transmitted without a destination, and never calls fetch", async () => {
    const { session, sent } = station({ destination: () => undefined });
    const outcome = await call(session, "BootNotification", boot);
    expect(outcome).toMatchObject({ ok: false, error: { kind: "transport" } });
    expect((outcome as { error: { cause: unknown } }).error.cause).toBeInstanceOf(
      NotTransmittedError,
    );
    expect(sent).toEqual([]);
  });

  const failures: readonly [string, unknown, string][] = [
    [
      "a refused connection",
      new TypeError("fetch failed", { cause: { code: "ECONNREFUSED" } }),
      "transport",
    ],
    ["a NotTransmittedError", new NotTransmittedError("no route"), "transport"],
    [
      "a reset connection",
      new TypeError("fetch failed", { cause: { code: "ECONNRESET" } }),
      "outcome-unknown",
    ],
    ["a value that is no error", "boom", "outcome-unknown"],
  ];

  it.each(failures)("ends as lost on %s", async (_, cause, kind) => {
    const { session, answers } = station();
    answers.push(() => Promise.reject(cause));
    const outcome = await call(session, "BootNotification", boot);
    expect(outcome).toMatchObject({ ok: false, error: { kind } });
  });

  it("fails as not transmitted when fetch throws before it starts", async () => {
    const time = createVirtualTime();
    const soap = createSoapChannel({
      dialect,
      role: "station",
      identity: "CP1",
      fetch: () => {
        throw new TypeError("bad init");
      },
      destination: () => ({ url: CSMS_URL }),
    });
    const endpoint = createSoapEndpoint("station", {
      offers: [soap16],
      clock: time.clock,
      scheduler: time.scheduler,
    });
    const { session } = openLogicalSession(endpoint, "station", {
      identity: "CP1",
      channel: soap.channel,
      initiator: () => "local",
      reason: () => "closed",
    });
    expect(await call(session, "BootNotification", boot)).toMatchObject({
      ok: false,
      error: { kind: "transport" },
    });
    expect(soap.busy).toBe(0);
  });

  it("is aborted once canceled, and the next CALL goes", async () => {
    const { session, sent, answers, soap } = station();
    const controller = new AbortController();
    const first = call(session, "BootNotification", boot, { signal: controller.signal });
    const second = call(session, "BootNotification", boot);
    await flush();
    expect(soap.busy).toBe(1);
    answers.push((entry) => response(200, ok(bootReply(entry))));
    controller.abort("enough");
    expect(await first).toMatchObject({ ok: false, error: { kind: "outcome-unknown" } });
    expect(sent[0]!.init.signal.aborted).toBe(true);
    expect(await second).toEqual({ ok: true, value: accepted });
    expect(sent).toHaveLength(2);
    await flush();
    expect(soap.busy).toBe(0);
  });

  it("is aborted at its response deadline", async () => {
    const { session, sent, time } = station({ deadlines: { responseMs: 1_000 } });
    const outcome = call(session, "BootNotification", boot);
    await flush();
    await time.advance(1_000);
    expect(await outcome).toEqual({
      ok: false,
      error: { kind: "outcome-unknown", reason: "response-deadline" },
    });
    expect(sent[0]!.init.signal.aborted).toBe(true);
  });

  it("is aborted when the channel closes, and the session ends", async () => {
    const { session, sent, soap } = station();
    const outcome = call(session, "BootNotification", boot);
    await flush();
    soap.close();
    soap.close();
    expect(await outcome).toMatchObject({ ok: false, error: { kind: "outcome-unknown" } });
    expect(sent[0]!.init.signal.aborted).toBe(true);
    expect(await call(session, "Heartbeat", {})).toMatchObject({
      ok: false,
      error: { kind: "closed" },
    });
  });

  it("ignores a response that arrives after the channel closed", async () => {
    const { session, answers, soap } = station();
    let answer!: (value: SoapFetchResponse) => void;
    answers.push(() => new Promise((resolve) => (answer = resolve)));
    const outcome = call(session, "BootNotification", boot);
    await flush();
    soap.close();
    answer(response(200, "<x/>"));
    await flush();
    expect(await outcome).toMatchObject({ ok: false, error: { kind: "outcome-unknown" } });
  });
});

describe("the destination of a CALL", () => {
  it("is read again at the write: a CALL encoded for an older one is not sent", async () => {
    let url = CSMS_URL;
    const { session, sent, answers } = station({ destination: () => ({ url }) });
    let answer!: (value: SoapFetchResponse) => void;
    answers.push(() => new Promise((resolve) => (answer = resolve)));
    const first = call(session, "BootNotification", boot);
    // Encoded now, written once the first has its reply.
    const second = call(session, "Heartbeat", {});
    await flush();
    url = "https://moved.example/ocpp";
    answer(response(200, ok(bootReply(sent[0]!))));
    expect(await first).toEqual({ ok: true, value: accepted });
    const outcome = await second;
    expect(outcome).toMatchObject({ ok: false, error: { kind: "transport" } });
    expect(sent).toHaveLength(1);
  });
});

describe("a request the channel is handed", () => {
  /** A CSMS session on a channel whose station the test plays. */
  function csms() {
    const time = createVirtualTime();
    const soap = createSoapChannel({
      dialect,
      role: "csms",
      identity: "CP1",
      fetch: () => Promise.reject(new Error("unused")),
      destination: () => ({ url: STATION_URL }),
    });
    const endpoint = createSoapEndpoint("csms", {
      offers: [soap16],
      clock: time.clock,
      scheduler: time.scheduler,
    });
    const { session } = openLogicalSession(endpoint, "csms", {
      identity: "CP1",
      channel: soap.channel,
      initiator: () => "peer",
      reason: () => "closed",
    });
    return { soap, session, time };
  }

  const requestOf = (
    payload: unknown = boot,
    addressing: Partial<Request["addressing"]> = {},
    identity = "CP1",
  ): Request => ({
    kind: "request",
    action: "BootNotification",
    sender: "station",
    chargeBoxIdentity: identity,
    addressing: {
      action: dialect.services.csms.operations.BootNotification!.request.action,
      messageId: `urn:uuid:${UUID}`,
      ...addressing,
    },
    payload,
  });

  const read = (body: string) => {
    const decoded = decodeSoap(dialect, body, { role: "station" });
    if (!decoded.ok) throw new Error(decoded.error.reason);
    return decoded.value;
  };

  it("is answered with its response on HTTP 200", async () => {
    const { soap, session } = csms();
    onCall(session, "BootNotification", () => accepted);
    const answer = await soap.request(requestOf());
    expect(answer.status).toBe(200);
    expect(answer.contentType).toBe(soapContentType(BOOT_RESPONSE));
    expect(read(answer.body)).toMatchObject({
      kind: "response",
      payload: accepted,
      addressing: { relatesTo: `urn:uuid:${UUID}` },
    });
    expect(soap.busy).toBe(0);
  });

  it.each([
    ["a missing member", { chargePointVendor: "Example" }],
    ["a mistyped member", { chargePointVendor: 1, chargePointModel: "A" }],
    ["an unknown member", { ...boot, unknown: 1 }],
  ])("maps a CALLERROR for %s, the sender's, to a Sender Fault on HTTP 400", async (_, payload) => {
    const { soap, session } = csms();
    onCall(session, "BootNotification", () => accepted);
    const answer = await soap.request(requestOf(payload));
    expect(answer.status).toBe(400);
    expect(answer.contentType).toBe(soapContentType(WSA_FAULT_ACTION));
    const fault = read(answer.body);
    expect(fault).toMatchObject({ kind: "fault", fault: { code: "Sender" } });
    expect(fault).toMatchObject({ addressing: { relatesTo: `urn:uuid:${UUID}` } });
  });

  it("maps any other CALLERROR to a Receiver Fault on HTTP 500, naming only its code", async () => {
    const { soap, session } = csms();
    onCall(session, "BootNotification", () =>
      callError("InternalError", "the peer said <secret>", {}),
    );
    const answer = await soap.request(requestOf());
    expect(answer.status).toBe(500);
    const fault = read(answer.body);
    expect(fault).toMatchObject({
      kind: "fault",
      fault: { code: "Receiver", reasons: [{ text: "InternalError" }] },
    });
    // A known action without a handler is Receiver too (implementation policy).
    const unhandled = csms();
    expect((await unhandled.soap.request(requestOf())).status).toBe(500);
  });

  const refused: readonly [string, Request, string | undefined][] = [
    ["another station's", requestOf(boot, {}, "CP2"), undefined],
    [
      "a non-anonymous ReplyTo",
      requestOf(boot, { replyTo: STATION_URL }),
      "OnlyAnonymousAddressSupported",
    ],
    [
      "a non-anonymous FaultTo",
      requestOf(boot, { faultTo: STATION_URL }),
      "OnlyAnonymousAddressSupported",
    ],
  ];

  it.each(refused)("refuses %s with a Sender Fault", async (_, request, subcode) => {
    const { soap, session } = csms();
    onCall(session, "BootNotification", () => accepted);
    const answer = await soap.request(request);
    expect(answer.status).toBe(400);
    const { fault } = read(answer.body) as Extract<SoapMessage, { kind: "fault" }>;
    expect(fault.code).toBe("Sender");
    expect(fault.subcodes.map(({ local }) => local)).toEqual(
      subcode === undefined ? [] : ["InvalidAddressingHeader", subcode],
    );
  });

  it("takes the anonymous ReplyTo and FaultTo", async () => {
    const { soap, session } = csms();
    onCall(session, "BootNotification", () => accepted);
    const answer = await soap.request(
      requestOf(boot, { replyTo: WSA_ANONYMOUS, faultTo: WSA_ANONYMOUS }),
    );
    expect(answer.status).toBe(200);
  });

  it("refuses a MessageID in progress, and keeps each reply on its exchange", async () => {
    const { soap, session } = csms();
    let release!: () => void;
    onCall(
      session,
      "BootNotification",
      () => new Promise((resolve) => (release = () => resolve(accepted))),
    );
    const first = soap.request(requestOf());
    await flush();
    const second = await soap.request(requestOf());
    expect(second.status).toBe(400);
    const { fault } = read(second.body) as Extract<SoapMessage, { kind: "fault" }>;
    expect(fault.subcodes).toEqual([
      { namespace: WSA_NAMESPACE, local: "InvalidAddressingHeader" },
      { namespace: WSA_NAMESPACE, local: "DuplicateMessageID" },
    ]);
    expect(soap.busy).toBe(1);
    release();
    expect((await first).status).toBe(200);
  });

  it("keeps the replies of concurrent requests on their exchanges, in any order", async () => {
    const { soap, session } = csms();
    const releases: ((interval: number) => void)[] = [];
    onCall(
      session,
      "BootNotification",
      () =>
        new Promise((resolve) => releases.push((interval) => resolve({ ...accepted, interval }))),
    );
    const first = soap.request(requestOf(boot, { messageId: "urn:a" }));
    const second = soap.request(requestOf(boot, { messageId: "urn:b" }));
    await flush();
    expect(soap.busy).toBe(2);
    releases[1]!(2);
    releases[0]!(1);
    const [a, b] = [read((await first).body), read((await second).body)];
    expect(a).toMatchObject({ addressing: { relatesTo: "urn:a" }, payload: { interval: 1 } });
    expect(b).toMatchObject({ addressing: { relatesTo: "urn:b" }, payload: { interval: 2 } });
    // Done, a MessageID is a new exchange: the engine never knew it.
    const again = soap.request(requestOf(boot, { messageId: "urn:a" }));
    await flush();
    releases[2]!(3);
    expect(read((await again).body)).toMatchObject({ payload: { interval: 3 } });
  });

  it("answers InternalError for a response its handler gives that the codec refuses", async () => {
    const { soap, session } = csms();
    onCall(session, "Heartbeat", () => ({ currentTime: "0000-01-01T00:00:00Z" }) as never);
    const request = { ...requestOf({}), action: "Heartbeat" } as Request;
    const answer = await soap.request(request);
    expect(answer.status).toBe(500);
    expect(read(answer.body)).toMatchObject({ fault: { reasons: [{ text: "InternalError" }] } });
  });

  it("forgets a request aborted by its client, whose reply is then not written", async () => {
    const { soap, session } = csms();
    let release!: () => void;
    onCall(
      session,
      "BootNotification",
      () => new Promise((resolve) => (release = () => resolve(accepted))),
    );
    const controller = new AbortController();
    const answer = soap.request(requestOf(), controller.signal);
    await flush();
    controller.abort();
    expect((await answer).status).toBe(500);
    // An abort after the answer changes nothing.
    const late = new AbortController();
    const answered = soap.request(requestOf(boot, { messageId: "urn:late" }), late.signal);
    await flush();
    release();
    expect((await answered).status).toBe(200);
    late.abort();
    expect(soap.busy).toBe(0);
    release();
    await flush();
    const aborted = new AbortController();
    aborted.abort();
    expect((await soap.request(requestOf(), aborted.signal)).status).toBe(500);
  });

  it("answers what waits with a Receiver Fault once closed, and what comes later too", async () => {
    const { soap, session } = csms();
    onCall(session, "BootNotification", () => new Promise(() => {}));
    const waiting = soap.request(requestOf());
    await flush();
    soap.close("bye");
    const answer = await waiting;
    expect(answer.status).toBe(500);
    expect(read(answer.body)).toMatchObject({ kind: "fault", fault: { code: "Receiver" } });
    expect((await soap.request(requestOf())).status).toBe(500);
    expect(soap.busy).toBe(0);
  });
});

describe("the channel alone", () => {
  let soap: SoapChannel | undefined;
  afterEach(() => soap?.close());

  it("writes CALLs and replies it encoded, and nothing else", async () => {
    soap = createSoapChannel({
      dialect,
      role: "station",
      identity: "CP1",
      fetch: () => Promise.reject(new Error("unused")),
      destination: () => ({ url: CSMS_URL }),
    });
    const { channel } = soap;
    expect(
      channel.encode({ kind: "send", messageId: "1", action: "X", payload: {} }),
    ).toMatchObject({ ok: false });
    expect(
      channel.encode({
        kind: "result-error",
        messageId: "1",
        code: "x",
        description: "",
        details: {},
      }),
    ).toMatchObject({ ok: false });
    // A reply with no request waiting for it.
    expect(channel.encode({ kind: "result", messageId: "1", payload: {} })).toMatchObject({
      ok: false,
    });
    // An action the station cannot call, and a payload the codec refuses.
    expect(
      channel.encode({ kind: "call", messageId: "1", action: "Reset", payload: {} }),
    ).toMatchObject({ ok: false });
    expect(
      channel.encode({ kind: "call", messageId: "1", action: "Heartbeat", payload: { x: 1 } }),
    ).toMatchObject({ ok: false });
    // A getter that throws is a failure, not a throw.
    const hostile = Object.defineProperty(
      { kind: "call", messageId: "1", action: "Heartbeat" },
      "payload",
      {
        get(): never {
          throw new Error("hostile");
        },
      },
    );
    expect(channel.encode(hostile as never)).toMatchObject({ ok: false });
    for (const head of [
      undefined,
      { kind: "send", messageId: "1" },
      { kind: "call", messageId: "9" },
      { kind: "result", messageId: "9" },
    ] as const) {
      await expect(channel.write("x", head)).rejects.toBeInstanceOf(NotTransmittedError);
    }
    soap.close();
    await expect(channel.write("x", { kind: "call", messageId: "1" })).rejects.toBeInstanceOf(
      NotTransmittedError,
    );
    channel.abandon?.("unknown");
  });

  it("forgets the oldest CALL encoded and never written past its bound", async () => {
    soap = createSoapChannel({
      dialect,
      role: "station",
      identity: "CP1",
      fetch: () => Promise.reject(new Error("unused")),
      destination: () => ({ url: CSMS_URL }),
    });
    const { channel } = soap;
    for (let id = 0; id <= 256; id += 1) {
      const message = { kind: "call", messageId: String(id), action: "Heartbeat", payload: {} };
      expect(channel.encode(message as never).ok).toBe(true);
    }
    await expect(channel.write("x", { kind: "call", messageId: "0" })).rejects.toThrow(
      "The CALL was not encoded by this channel",
    );
  });

  it("gives every CALL an absolute IRI as its MessageID", () => {
    expect(soapMessageId(UUID.toUpperCase())).toBe(`urn:uuid:${UUID}`);
    expect(soapMessageId("1 2")).toBe("urn:ocpp-ts:id:1%202");
  });

  it("reads a media type and its parameters", () => {
    expect(parseMediaType('Application/SOAP+XML ; Charset=UTF-8; action="a\\"b";')).toEqual({
      type: "application/soap+xml",
      parameters: new Map([
        ["charset", "UTF-8"],
        ["action", 'a"b'],
      ]),
    });
    for (const malformed of [
      "",
      "text",
      "a/b c",
      "a/b;=x",
      "a/b;x",
      'a/b;x="open',
      "a/b;x=",
      "a/b;x=1;x=2",
    ]) {
      expect(parseMediaType(malformed)).toBeUndefined();
    }
    expect(checkSoapContentType("application/soap+xml", "a")).toBeUndefined();
    expect(checkSoapContentType('application/soap+xml;action="a"', "a")).toBeUndefined();
    expect(checkSoapContentType(null, "a")).toBe("The body is not application/soap+xml");
  });
});
