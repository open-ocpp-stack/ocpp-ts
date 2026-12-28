// The channel of an OCPP-S logical session: mapping, HTTP correlation, Faults,
// deadlines and cancellation (ADR 0019).
import { defineSoapOffer } from "../src/offer.js";
import { afterEach, describe, expect, it } from "vite-plus/test";
import { NotTransmittedError, call, callError, onCall } from "@open-ocpp-stack/ocpp-ts/rpc";
import type { CallFailure } from "@open-ocpp-stack/ocpp-ts/rpc";
import { createSoapEndpoint, openLogicalSession } from "@open-ocpp-stack/ocpp-ts/rpc/transport";
import { noReply } from "@open-ocpp-stack/ocpp-ts/rpc/testing";
import { createVirtualTime } from "../../sdk/src/testing/index.js";
import {
  SoapHttpError,
  checkSoapContentType,
  createSoapChannel,
  isConnectFailure,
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
  WSA_ADDRESSING_FAULT_ACTION,
  WSA_ANONYMOUS,
  WSA_FAULT_ACTION,
  WSA_NAMESPACE,
  cxfFaultAction,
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
const soap16 = defineSoapOffer();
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
    notTransmitted?: (cause: unknown) => boolean;
    limits?: { maxBytes: number };
    cxfFaults?: boolean;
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
    ...(options.notTransmitted && { notTransmitted: options.notTransmitted }),
    ...(options.cxfFaults !== undefined && { cxfFaults: options.cxfFaults }),
    scheduler: time.scheduler,
  });
  const endpoint = createSoapEndpoint("station", {
    offers: [soap16],
    clock: time.clock,
    scheduler: time.scheduler,
    ...(options.deadlines && { deadlines: options.deadlines }),
    ...(options.limits && { limits: options.limits }),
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

  it("refuses a SOAP response without a body", async () => {
    const { session, answers } = station();
    answers.push(() => response(200, "", soapContentType(BOOT_RESPONSE), {}, false));
    expect(invalid(await call(session, "BootNotification", boot))).toBe("invalid-response");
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
    ["another RelatesTo", (entry) => response(200, ok(bootReply(entry, "urn:other")))],
    [
      "another Content-Type action",
      (entry) => response(200, ok(bootReply(entry)), soapContentType("urn:other")),
    ],
    ["a response with HTTP 500", (entry) => response(500, ok(bootReply(entry)))],
    [
      "a Sender Fault with HTTP 500",
      ({ request }) =>
        response(500, faultOf(request.addressing.messageId), soapContentType(WSA_FAULT_ACTION)),
    ],
    [
      "a Receiver Fault with HTTP 400",
      ({ request }) =>
        response(
          400,
          ok(
            encodeSoapFault({
              code: "Receiver",
              reason: "no",
              addressing: { relatesTo: request.addressing.messageId },
            }),
          ),
          soapContentType(WSA_FAULT_ACTION),
        ),
    ],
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
  ];

  // Transport, not SOAP: the peer may have acted on the request.
  const unreadable: readonly [string, (entry: Sent) => SoapFetchResponse][] = [
    ["a redirect", () => response(302, "", null, { location: "https://elsewhere.example/" })],
    ["a body that is not SOAP", (entry) => response(200, ok(bootReply(entry)), "text/html")],
    ["no Content-Type", (entry) => response(200, ok(bootReply(entry)), null)],
    [
      "a charset other than UTF-8",
      (entry) => response(200, ok(bootReply(entry)), "application/soap+xml; charset=iso-8859-1"),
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

  it.each(unreadable)("loses the CALL, outcome unknown, on %s", async (_, answer) => {
    const { session, answers, soap } = station();
    answers.push(answer);
    const outcome = await call(session, "BootNotification", boot);
    expect(outcome).toMatchObject({ ok: false, error: { kind: "outcome-unknown" } });
    const { cause } = (outcome as { error: { cause: SoapHttpError } }).error;
    expect(cause).toBeInstanceOf(SoapHttpError);
    expect(typeof cause.status).toBe("number");
    await flush();
    expect(soap.busy).toBe(0);
  });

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

  it("stops reading a stream past its limit: cancelled, released, outcome unknown", async () => {
    for (const failing of [false, true]) {
      const { session, answers } = station({ maxBytes: 4 });
      let cancelled = 0;
      const body = new ReadableStream<Uint8Array>({
        pull(controller) {
          controller.enqueue(new Uint8Array(8));
        },
        cancel() {
          cancelled += 1;
          if (failing) throw new Error("cannot cancel");
        },
      });
      answers.push(() => ({ ...response(200, ""), body }));
      expect(await call(session, "BootNotification", boot)).toMatchObject({
        ok: false,
        error: {
          kind: "outcome-unknown",
          cause: { message: "The response exceeds the byte limit" },
        },
      });
      expect(cancelled).toBe(1);
      expect(body.locked).toBe(false);
    }
  });

  it("reads a body of thousands of small chunks into one buffer", async () => {
    const { session, answers } = station();
    answers.push((entry) => {
      const bytes = new TextEncoder().encode(ok(bootReply(entry)));
      let index = 0;
      return {
        ...response(200, ""),
        body: new ReadableStream<Uint8Array>({
          pull(controller) {
            if (index === bytes.length) return controller.close();
            controller.enqueue(bytes.slice(index, index + 1));
            index += 1;
          },
        }),
      };
    });
    expect(await call(session, "BootNotification", boot)).toEqual({ ok: true, value: accepted });
  });

  it("refuses a declared length past the limit without reading the body", async () => {
    const { session, answers } = station({ maxBytes: 64 });
    let cancelled = false;
    answers.push(() => ({
      ...response(200, "", soapContentType(BOOT_RESPONSE), { "content-length": "65" }),
      body: new ReadableStream({
        cancel() {
          cancelled = true;
        },
      }),
    }));
    const outcome = await call(session, "BootNotification", boot);
    expect(outcome).toMatchObject({ ok: false, error: { kind: "outcome-unknown" } });
    expect(cancelled).toBe(true);
  });

  it("loses the CALL when the body fails as it is read", async () => {
    const { session, answers } = station();
    const failure = new Error("reset mid-body");
    answers.push(() => ({
      ...response(200, ""),
      body: new ReadableStream({
        pull() {
          throw failure;
        },
      }),
    }));
    const outcome = await call(session, "BootNotification", boot);
    expect(outcome).toMatchObject({
      ok: false,
      error: { kind: "outcome-unknown", cause: { message: "The response could not be read" } },
    });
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

  const refused = new TypeError("fetch failed", { cause: { code: "ECONNREFUSED" } });
  const failures: readonly [string, unknown, string, boolean][] = [
    ["a NotTransmittedError", new NotTransmittedError("no route"), "transport", false],
    ["a refused connection, by default", refused, "outcome-unknown", false],
    ["a refused connection, by a direct client's contract", refused, "transport", true],
    [
      "a reset connection, by a direct client's contract",
      new TypeError("fetch failed", { cause: { code: "ECONNRESET" } }),
      "outcome-unknown",
      true,
    ],
    ["a value that is no error", "boom", "outcome-unknown", true],
  ];

  it.each(failures)("ends as lost on %s", async (_, cause, kind, direct) => {
    const { session, answers } = station(direct ? { notTransmitted: isConnectFailure } : {});
    answers.push(() => Promise.reject(cause));
    const outcome = await call(session, "BootNotification", boot);
    expect(outcome).toMatchObject({ ok: false, error: { kind } });
    if (kind === "transport") {
      expect((outcome as { error: { cause: unknown } }).error.cause).toBeInstanceOf(
        NotTransmittedError,
      );
    }
  });

  it("ends as outcome unknown when its notTransmitted hook throws", async () => {
    const { session, answers } = station({
      notTransmitted: () => {
        throw new Error("hook failed");
      },
    });
    answers.push(() => Promise.reject(refused));
    expect(await call(session, "BootNotification", boot)).toMatchObject({
      ok: false,
      error: { kind: "outcome-unknown" },
    });
  });

  it("follows a cause chain to a connection code, and never loops on a cycle", () => {
    const cyclic: { code?: string; cause?: unknown } = {};
    cyclic.cause = { cause: cyclic };
    expect(isConnectFailure(cyclic)).toBe(false);
    expect(isConnectFailure({ cause: { cause: { code: "ENOTFOUND" } } })).toBe(true);
    let deep: unknown = { code: "ECONNREFUSED" };
    for (let depth = 0; depth < 8; depth += 1) deep = { cause: deep };
    expect(isConnectFailure(deep)).toBe(false);
    for (const value of [undefined, null, "ECONNREFUSED", { code: 1 }]) {
      expect(isConnectFailure(value)).toBe(false);
    }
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

  it("is released at once when given up, even by a client that ignores the abort", async () => {
    const time = createVirtualTime();
    const sent: SoapFetchInit[] = [];
    let late!: (response: SoapFetchResponse) => void;
    let cancelled = false;
    // Never settles on an abort: only `late` settles the first request.
    const fetch: SoapFetch = (_, init) => {
      sent.push(init);
      if (sent.length === 1) return new Promise((resolve) => (late = resolve));
      const read = decodeSoap(dialect, init.body, { role: "csms" });
      const request = (read as { value: Request }).value;
      return Promise.resolve(response(200, ok(bootReply({ url: "", init, request }))));
    };
    const soap = createSoapChannel({
      dialect,
      role: "station",
      identity: "CP1",
      fetch,
      destination: () => ({ url: CSMS_URL }),
    });
    const endpoint = createSoapEndpoint("station", {
      offers: [soap16],
      clock: time.clock,
      scheduler: time.scheduler,
      deadlines: { responseMs: null },
    });
    const { session } = openLogicalSession(endpoint, "station", {
      identity: "CP1",
      channel: soap.channel,
      initiator: () => "local",
      reason: () => "closed",
    });
    const controller = new AbortController();
    const first = call(session, "BootNotification", boot, { signal: controller.signal });
    const second = call(session, "BootNotification", boot);
    await flush();
    controller.abort("enough");
    expect(await first).toMatchObject({ ok: false, error: { kind: "outcome-unknown" } });
    // No response deadline: only the release lets the second CALL go.
    expect(await second).toEqual({ ok: true, value: accepted });
    await flush();
    expect(soap.busy).toBe(0);
    // The late answer is cancelled, and changes nothing.
    const replyOfFirst = ok(
      encodeSoapResponse(dialect, {
        requester: "station",
        action: "BootNotification",
        payload: { ...accepted, interval: 1 },
        addressing: { relatesTo: "urn:none" },
      }),
    );
    late({
      ...response(200, replyOfFirst),
      body: new ReadableStream({
        cancel() {
          cancelled = true;
        },
      }),
    });
    await flush();
    expect(cancelled).toBe(true);
    expect(soap.busy).toBe(0);
  });

  /** A station on `fetch`, without a response deadline: only a release frees a CALL. */
  function reentrant(fetch: SoapFetch) {
    const time = createVirtualTime();
    const soap = createSoapChannel({
      dialect,
      role: "station",
      identity: "CP1",
      fetch,
      destination: () => ({ url: CSMS_URL }),
    });
    const endpoint = createSoapEndpoint("station", {
      offers: [soap16],
      clock: time.clock,
      scheduler: time.scheduler,
      deadlines: { responseMs: null },
    });
    const { session } = openLogicalSession(endpoint, "station", {
      identity: "CP1",
      channel: soap.channel,
      initiator: () => "local",
      reason: () => "closed",
    });
    return { soap, session };
  }

  it.each([
    ["returns a pending promise", false],
    ["throws", true],
  ])("is released when its client cancels it synchronously, then %s", async (_, throws) => {
    const controller = new AbortController();
    const signals: AbortSignal[] = [];
    const { soap, session } = reentrant((_url, init) => {
      signals.push(init.signal);
      if (signals.length === 1) {
        controller.abort("from the client");
        if (throws) throw new TypeError("gone");
        return new Promise(() => {});
      }
      const read = decodeSoap(dialect, init.body, { role: "csms" });
      const request = (read as { value: Request }).value;
      return Promise.resolve(response(200, ok(bootReply({ url: "", init, request }))));
    });
    const first = call(session, "BootNotification", boot, { signal: controller.signal });
    const second = call(session, "BootNotification", boot);
    expect(await first).toMatchObject({ ok: false });
    expect(signals[0]!.aborted).toBe(true);
    // No response deadline: only the release lets the second CALL go.
    expect(await second).toEqual({ ok: true, value: accepted });
    await flush();
    expect(soap.busy).toBe(0);
  });

  it("is released when its client closes the session synchronously", async () => {
    let soap!: SoapChannel;
    const signals: AbortSignal[] = [];
    const setup = reentrant((_url, init) => {
      signals.push(init.signal);
      soap.close("from the client");
      return new Promise(() => {});
    });
    soap = setup.soap;
    expect((await call(setup.session, "BootNotification", boot)).ok).toBe(false);
    expect(signals[0]!.aborted).toBe(true);
    expect(soap.busy).toBe(0);
  });

  it("tells nothing of an exchange given up just before the channel closes", async () => {
    const { soap, session } = station();
    const controller = new AbortController();
    const outcome = call(session, "BootNotification", boot, { signal: controller.signal });
    await flush();
    controller.abort("enough");
    soap.close("bye");
    expect((await outcome).ok).toBe(false);
    expect(soap.busy).toBe(0);
  });

  it("never lets refused CALLs invalidate one already waiting", async () => {
    const { session, answers, sent } = station();
    let answer!: (value: SoapFetchResponse) => void;
    answers.push(() => new Promise((resolve) => (answer = resolve)));
    const first = call(session, "BootNotification", boot);
    // Encoded now, written once the first has its reply.
    const waiting = call(session, "BootNotification", boot);
    for (let index = 0; index < 300; index += 1) {
      const refusedCall = await call(session, "BootNotification", {
        chargePointVendor: 1,
      } as never);
      // Each one encoded, and refused: by the codec here, by the schema otherwise.
      expect(refusedCall.ok).toBe(false);
    }
    answers.push((entry) => response(200, ok(bootReply(entry))));
    answer(response(200, ok(bootReply(sent[0]!))));
    expect(await first).toEqual({ ok: true, value: accepted });
    expect(await waiting).toEqual({ ok: true, value: accepted });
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

describe("the Faults of an Apache CXF peer (#341)", () => {
  const cs = dialect.services.csms;
  const bootFault = cxfFaultAction(cs, "BootNotification");
  /** A Fault as SteVe 3.15.0 writes it, with its prefixes and its default action. */
  const cxf = (relatesTo: string, action = bootFault, code = "Sender") =>
    `<soap:Envelope xmlns:soap="http://www.w3.org/2003/05/soap-envelope"><soap:Header>` +
    `<Action xmlns="http://www.w3.org/2005/08/addressing">${action}</Action>` +
    `<MessageID xmlns="http://www.w3.org/2005/08/addressing">urn:uuid:${UUID}</MessageID>` +
    `<To xmlns="http://www.w3.org/2005/08/addressing">http://www.w3.org/2005/08/addressing/anonymous</To>` +
    `<RelatesTo xmlns="http://www.w3.org/2005/08/addressing">${relatesTo}</RelatesTo></soap:Header>` +
    `<soap:Body><soap:Fault><soap:Code><soap:Value>soap:${code}</soap:Value><soap:Subcode>` +
    `<soap:Value xmlns:ns1="urn://Ocpp/Cs/2015/10/">ns1:SecurityError</soap:Value></soap:Subcode></soap:Code>` +
    `<soap:Reason><soap:Text xml:lang="en">Sender failed authentication or is not authorized to use the requested operation.</soap:Text></soap:Reason>` +
    `</soap:Fault></soap:Body></soap:Envelope>`;
  const plain = "application/soap+xml; charset=UTF-8";
  const remote = (deviations?: string[], code = "Sender") => ({
    ok: false,
    error: {
      kind: "remote",
      code,
      description:
        "Sender failed authentication or is not authorized to use the requested operation.",
      details: {
        subcodes: [{ namespace: "urn://Ocpp/Cs/2015/10/", local: "SecurityError" }],
        ...(deviations && { deviations }),
      },
    },
  });

  it("derives CXF's action from the dialect: URN target namespace, port type, operation", () => {
    expect(bootFault).toBe(
      "urn://Ocpp/Cs/2015/10/:CentralSystemService:BootNotification:Fault:SoapFault",
    );
    expect(cxfFaultAction(dialect.services.station, "Reset")).toBe(
      "urn://Ocpp/Cp/2015/10/:ChargePointService:Reset:Fault:SoapFault",
    );
  });

  it("refuses such a Fault by default, as a reply that does not answer the CALL", async () => {
    const { session, answers } = station();
    answers.push(({ request }) => response(500, cxf(request.addressing.messageId), plain));
    const outcome = await call(session, "BootNotification", boot);
    expect(invalid(outcome)).toBe("invalid-response");
    expect((outcome as { error: { message: string } }).error.message).toBe(
      "The response was refused: action-mismatch",
    );
  });

  it("reads SteVe's Sender Fault on HTTP 500 when asked, naming both deviations", async () => {
    const { session, answers } = station({ cxfFaults: true });
    answers.push(({ request }) => response(500, cxf(request.addressing.messageId), plain));
    expect(await call(session, "BootNotification", boot)).toEqual(
      remote(["cxf-fault-action", "sender-on-500"]),
    );
  });

  it.each([
    ["a Sender Fault on 400", 400, "Sender", ["cxf-fault-action"]],
    ["a Receiver Fault on 500", 500, "Receiver", ["cxf-fault-action"]],
  ])(
    "reads %s with CXF's action, naming that deviation alone",
    async (_, status, code, deviations) => {
      const { session, answers } = station({ cxfFaults: true });
      answers.push(({ request }) =>
        response(status, cxf(request.addressing.messageId, bootFault, code), plain),
      );
      expect(await call(session, "BootNotification", boot)).toEqual(remote(deviations, code));
    },
  );

  it("names no deviation for a Fault that has none", async () => {
    const { session, answers } = station({ cxfFaults: true });
    answers.push(({ request }) =>
      response(400, cxf(request.addressing.messageId, WSA_FAULT_ACTION), plain),
    );
    expect(await call(session, "BootNotification", boot)).toEqual(remote());
  });

  it.each([
    ["the CXF action of another operation", cxfFaultAction(cs, "Heartbeat"), 500, "Sender"],
    [
      "CXF's action of the peer's other service",
      cxfFaultAction(dialect.services.station, "BootNotification"),
      500,
      "Sender",
    ],
    ["a Sender Fault on 500 with the WS-Addressing action", WSA_FAULT_ACTION, 500, "Sender"],
    ["a Receiver Fault on 400 with CXF's action", bootFault, 400, "Receiver"],
    ["a CXF Fault on 200", bootFault, 200, "Sender"],
    [
      // CXF names the fault after the exception thrown: measured with CXF 4.2.5.
      "the action of a CXF service that threw another exception",
      bootFault.replace(/SoapFault$/, "UnsupportedOperationException"),
      500,
      "Receiver",
    ],
  ])("still refuses %s", async (_, action, status, code) => {
    const { session, answers } = station({ cxfFaults: true });
    answers.push(({ request }) =>
      response(status, cxf(request.addressing.messageId, action, code), plain),
    );
    expect(invalid(await call(session, "BootNotification", boot))).toBe("invalid-response");
  });

  it("still refuses an uncorrelated CXF Fault", async () => {
    const { session, answers } = station({ cxfFaults: true });
    answers.push(() => response(500, cxf("urn:other"), plain));
    expect(invalid(await call(session, "BootNotification", boot))).toBe("invalid-response");
  });

  it("refuses an option that is not a boolean", () => {
    expect(() =>
      createSoapChannel({
        dialect,
        role: "station",
        identity: "CP1",
        fetch: () => Promise.reject(new Error("unused")),
        destination: () => undefined,
        cxfFaults: "yes" as unknown as boolean,
      }),
    ).toThrow(new TypeError("cxfFaults must be a boolean"));
  });
});

describe("a station with a CALL of its own pending", () => {
  it("answers a request of its CSMS without waiting for that CALL", async () => {
    const { soap, session, sent } = station();
    onCall(session, "Reset", () => ({ status: "Accepted" }));
    const pending = call(session, "BootNotification", boot);
    await flush();
    expect(sent).toHaveLength(1);
    const reset: Request = {
      kind: "request",
      action: "Reset",
      sender: "csms",
      chargeBoxIdentity: "CP1",
      addressing: {
        action: dialect.services.station.operations.Reset!.request.action,
        messageId: "urn:reset",
      },
      payload: { type: "Soft" },
    };
    const answer = await soap.request(reset);
    expect(answer.status).toBe(200);
    const decoded = decodeSoap(dialect, answer.body, { role: "csms" });
    expect(decoded).toMatchObject({
      ok: true,
      value: { kind: "response", payload: { status: "Accepted" } },
    });
    soap.close("bye");
    expect((await pending).ok).toBe(false);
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
  function csms(options: { requestMs?: number; timers?: boolean } = {}) {
    const time = createVirtualTime();
    const soap = createSoapChannel({
      dialect,
      role: "csms",
      identity: "CP1",
      fetch: () => Promise.reject(new Error("unused")),
      destination: () => ({ url: STATION_URL }),
      ...(!options.timers && { scheduler: time.scheduler }),
      ...(options.requestMs !== undefined && { requestMs: options.requestMs }),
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

  // OCPP-S 1.6 §3.5 and §3.9 mark MessageID and To "Required: Yes".
  it("addresses each response and each Fault with a MessageID of its own and the anonymous To", async () => {
    const { soap, session } = csms();
    let refuse = false;
    onCall(session, "BootNotification", () =>
      refuse ? callError("InternalError", "no", {}) : accepted,
    );
    const answers = [await soap.request(requestOf())];
    refuse = true;
    answers.push(await soap.request(requestOf()));
    const ids = answers.map(({ body }) => {
      const { addressing } = read(body);
      expect(addressing).toMatchObject({
        relatesTo: `urn:uuid:${UUID}`,
        to: "http://www.w3.org/2005/08/addressing/anonymous",
      });
      expect(body).toMatch(
        /<a:MessageID s:mustUnderstand="true">urn:uuid:[0-9a-f-]{36}<\/a:MessageID>/,
      );
      expect(body).toContain(
        '<a:To s:mustUnderstand="true">http://www.w3.org/2005/08/addressing/anonymous</a:To>',
      );
      return addressing.messageId;
    });
    expect(ids[0]).not.toBe(ids[1]);
    expect(ids).not.toContain(`urn:uuid:${UUID}`);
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

  it("maps any other CALLERROR to a Receiver Fault on HTTP 500, with its description", async () => {
    const { soap, session } = csms();
    onCall(session, "BootNotification", () =>
      callError("InternalError", "the peer said <secret>", {}),
    );
    const answer = await soap.request(requestOf());
    expect(answer.status).toBe(500);
    const fault = read(answer.body);
    expect(fault).toMatchObject({
      kind: "fault",
      fault: { code: "Receiver", reasons: [{ text: "InternalError: the peer said <secret>" }] },
    });
    // A known action without a handler is Receiver too (implementation policy).
    const unhandled = csms();
    expect((await unhandled.soap.request(requestOf())).status).toBe(500);
  });

  it.each([
    ["PropertyConstraintViolation", "unknown connectorId 9", 400, "Sender"],
    ["PropertyConstraintViolation", `<connectorId> & "9" > ']]>' é`, 400, "Sender"],
    ["InternalError", "the connector is locked", 500, "Receiver"],
  ] as const)(
    "tells the caller of an SDK station the %s: %s",
    async (code, text, status, faultCode) => {
      const { soap, session } = csms();
      onCall(session, "StatusNotification", () => callError(code, text, {}));
      const peer = station();
      const statuses: number[] = [];
      peer.answers.push(async ({ request }) => {
        const answer = await soap.request(request);
        statuses.push(answer.status);
        return response(answer.status, answer.body, answer.contentType);
      });
      const payload = { connectorId: 9, errorCode: "NoError", status: "Available" } as const;
      expect(await call(peer.session, "StatusNotification", payload)).toEqual({
        ok: false,
        error: {
          kind: "remote",
          code: faultCode,
          description: `${code}: ${text}`,
          details: { subcodes: [] },
        },
      });
      expect(statuses).toEqual([status]);
    },
  );

  it.each([
    ["has no description", () => callError("InternalError")],
    ["has one that XML cannot carry", () => callError("InternalError", "bell \u0007")],
    [
      "is that of a handler that threw",
      () => {
        throw new Error("the peer said <secret>");
      },
    ],
  ])("names only the code of a CALLERROR that %s", async (_, handler) => {
    const { soap, session } = csms();
    onCall(session, "BootNotification", handler);
    const answer = await soap.request(requestOf());
    expect(answer.status).toBe(500);
    expect(read(answer.body)).toMatchObject({
      fault: { code: "Receiver", reasons: [{ text: "InternalError" }] },
    });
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

  it("ends an exchange its engine never answers at requestMs, and ignores the late reply", async () => {
    const { soap, session, time } = csms({ requestMs: 1000 });
    let release!: () => void;
    onCall(
      session,
      "BootNotification",
      () => new Promise((resolve) => (release = () => resolve(accepted))),
    );
    const answer = soap.request(requestOf());
    await flush();
    expect(soap.busy).toBe(1);
    await time.advance(999);
    await flush();
    expect(soap.busy).toBe(1);
    await time.advance(1);
    const ended = await answer;
    expect(ended.status).toBe(500);
    expect(read(ended.body)).toMatchObject({
      fault: { code: "Receiver", reasons: [{ text: "No reply in time" }] },
    });
    expect(soap.busy).toBe(0);
    release();
    await flush();
    expect(soap.busy).toBe(0);
    // The MessageID is free again: the exchange is over.
    onCall(session, "Heartbeat", () => ({ currentTime: "2026-01-01T00:00:00Z" }));
    const heartbeat = { ...requestOf({}), action: "Heartbeat" } as Request;
    expect((await soap.request(heartbeat)).status).toBe(200);
  });

  it("answers a CALL that noReply leaves unanswered with its Receiver Fault, at requestMs", async () => {
    const { soap, session, time } = csms({ requestMs: 1000 });
    const outcomes: unknown[] = [];
    let silent = true;
    onCall(session, "BootNotification", (_, { afterReply }) => {
      afterReply((outcome) => void outcomes.push(outcome));
      return silent ? noReply() : accepted;
    });
    // One after the other, more than the 16 places of the handlers: none is refused.
    const ignored: ReturnType<typeof soap.request>[] = [];
    for (let index = 0; index < 20; index += 1) {
      ignored.push(soap.request(requestOf(boot, { messageId: `urn:ignored${index}` })));
      await flush();
    }
    // The session is done with them, the HTTP exchanges are not.
    expect(outcomes).toEqual(Array.from({ length: 20 }, () => ({ kind: "withheld" })));
    expect(soap.busy).toBe(20);
    silent = false;
    expect((await soap.request(requestOf(boot, { messageId: "urn:answered" }))).status).toBe(200);
    await time.advance(999);
    expect(soap.busy).toBe(20);
    await time.advance(1);
    for (const { status, body } of await Promise.all(ignored)) {
      expect(status).toBe(500);
      expect(read(body)).toMatchObject({
        fault: { code: "Receiver", reasons: [{ text: "No reply in time" }] },
      });
    }
    expect(soap.busy).toBe(0);
  });

  it("counts requestMs with timers when given no scheduler", async () => {
    const { soap, session } = csms({ requestMs: 5, timers: true });
    onCall(session, "BootNotification", () => new Promise(() => {}));
    expect((await soap.request(requestOf())).status).toBe(500);
    expect(soap.busy).toBe(0);
  });

  it("ends every exchange of a saturated engine, whose replies never come", async () => {
    const { soap, session, time } = csms({ requestMs: 1000 });
    onCall(session, "BootNotification", () => new Promise(() => {}));
    const answers = Array.from({ length: 40 }, (_, index) =>
      soap.request(requestOf(boot, { messageId: `urn:m${index}` })),
    );
    await flush();
    await time.advance(1000);
    const statuses = (await Promise.all(answers)).map(({ status }) => status);
    expect(new Set(statuses)).toEqual(new Set([500]));
    expect(soap.busy).toBe(0);
  });

  it("removes its abort listener once answered", async () => {
    const { soap, session } = csms();
    onCall(session, "BootNotification", () => accepted);
    const controller = new AbortController();
    const counts = { add: 0, remove: 0 };
    const signal = controller.signal;
    const add = signal.addEventListener.bind(signal);
    const remove = signal.removeEventListener.bind(signal);
    Object.defineProperty(signal, "addEventListener", {
      value: (...args: Parameters<typeof add>) => {
        counts.add += 1;
        add(...args);
      },
    });
    Object.defineProperty(signal, "removeEventListener", {
      value: (...args: Parameters<typeof remove>) => {
        counts.remove += 1;
        remove(...args);
      },
    });
    expect((await soap.request(requestOf(), signal)).status).toBe(200);
    expect(counts).toEqual({ add: 1, remove: 1 });
  });

  it("names the WS-Addressing fault action on an addressing refusal, the SOAP one else", async () => {
    const { soap, session } = csms();
    let release!: () => void;
    onCall(
      session,
      "BootNotification",
      () => new Promise((resolve) => (release = () => resolve(accepted))),
    );
    const anonymous = await soap.request(requestOf(boot, { replyTo: STATION_URL }));
    expect(anonymous.contentType).toBe(soapContentType(WSA_ADDRESSING_FAULT_ACTION));
    expect(read(anonymous.body)).toMatchObject({
      addressing: { action: WSA_ADDRESSING_FAULT_ACTION },
    });
    const first = soap.request(requestOf());
    await flush();
    const duplicate = await soap.request(requestOf());
    expect(duplicate.contentType).toBe(soapContentType(WSA_ADDRESSING_FAULT_ACTION));
    expect(read(duplicate.body)).toMatchObject({
      addressing: { action: WSA_ADDRESSING_FAULT_ACTION },
    });
    release();
    await first;
    const other = await soap.request(requestOf(boot, {}, "CP2"));
    expect(other.contentType).toBe(soapContentType(WSA_FAULT_ACTION));
    expect(read(other.body)).toMatchObject({ addressing: { action: WSA_FAULT_ACTION } });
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

  it("writes a CALL only with the meta of its own encoding", async () => {
    soap = createSoapChannel({
      dialect,
      role: "station",
      identity: "CP1",
      fetch: () => Promise.reject(new Error("unused")),
      destination: () => ({ url: CSMS_URL }),
    });
    const { channel } = soap;
    const encoded = channel.encode({
      kind: "call",
      messageId: "1",
      action: "Heartbeat",
      payload: {},
    });
    expect(encoded.ok).toBe(true);
    const meta = (encoded as { value: { meta: unknown } }).value.meta;
    // Forged or copied meta is not this channel's.
    for (const forged of [undefined, { ...(meta as object) }, "meta"]) {
      await expect(
        channel.write("x", { kind: "call", messageId: "1", meta: forged }),
      ).rejects.toThrow("The CALL was not encoded by this channel");
    }
    await expect(channel.write("x", { kind: "result", messageId: "1", meta })).rejects.toThrow(
      "No request waits for this reply",
    );
  });

  it("gives every CALL an absolute IRI as its MessageID", () => {
    expect(soapMessageId(UUID)).toBe(`urn:uuid:${UUID}`);
    // Another spelling is another id, which never maps onto the first.
    expect(soapMessageId(UUID.toUpperCase())).toBe(`urn:ocpp-ts:id:${UUID.toUpperCase()}`);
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
