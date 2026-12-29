// The station of OCPP 1.6S (ADR 0019): its CALLs to the CSMS, and the
// requests of the CSMS its ChargePointService answers.
import { defineSoapOffer } from "../src/offer.js";
import { describe, expect, it } from "vite-plus/test";
import { call, onCall, onEvent } from "@open-ocpp-stack/ocpp-ts/rpc";
import { claimFrames, sendRaw } from "@open-ocpp-stack/ocpp-ts/rpc/testing";
import { EVERY_EVENT_TYPE, expectNoSecret } from "../../sdk/test/secret-leaks.js";
import { createVirtualTime } from "../../sdk/src/testing/index.js";
import type { SoapFetch, SoapFetchInit } from "../src/channel.js";
import {
  cxfFaultAction,
  decodeSoap,
  encodeSoapFault,
  encodeSoapRequest,
  encodeSoapResponse,
  soapContentType,
} from "../src/index.js";
import type { SoapMessage } from "../src/index.js";
import { createSoapStation } from "../src/transport.js";
import type { SoapHttpRequest } from "../src/transport.js";
import { dialect } from "../src/v16.js";

const soap16 = defineSoapOffer();
const CSMS = "https://csms.example/ocpp";
const OWN = "https://cp1.example/ocpp";
const accepted = { status: "Accepted", currentTime: "2026-01-01T00:00:00Z", interval: 60 } as const;
const RESET = dialect.services.station.operations.Reset!.request.action;

type Request = Extract<SoapMessage, { kind: "request" }>;

function station(overrides: Record<string, unknown> = {}) {
  const time = createVirtualTime();
  const sent: { url: string; init: SoapFetchInit; request: Request }[] = [];
  const fetch: SoapFetch = (url, init) => {
    const read = decodeSoap(dialect, init.body, { role: "csms" });
    const request = (read as { value: Request }).value;
    sent.push({ url, init, request });
    const body = encodeSoapResponse(dialect, {
      requester: "station",
      action: "BootNotification",
      payload: accepted,
      addressing: { relatesTo: request.addressing.messageId },
    });
    const bytes = new TextEncoder().encode((body as { value: string }).value);
    const type = soapContentType(
      dialect.services.csms.operations.BootNotification!.response.action,
    );
    return Promise.resolve({
      status: 200,
      headers: { get: (name: string) => (name === "content-type" ? type : null) },
      body: new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(bytes);
          controller.close();
        },
      }),
    });
  };
  const created = createSoapStation({
    offers: [soap16],
    identity: "CP1",
    csmsUrl: CSMS,
    from: OWN,
    headers: { authorization: "Basic cp1" },
    authenticate: (request) =>
      request.headers.get("authorization") === "Basic csms" ? {} : undefined,
    fetch,
    clock: time.clock,
    scheduler: time.scheduler,
    ...overrides,
  });
  return { ...created, sent, time };
}

function resetRequest(identity = "CP1", authorization = "Basic csms"): SoapHttpRequest {
  const written = encodeSoapRequest(dialect, {
    sender: "csms",
    action: "Reset",
    chargeBoxIdentity: identity,
    payload: { type: "Soft" },
    addressing: { messageId: "urn:uuid:1", to: OWN },
  });
  const bytes = new TextEncoder().encode((written as { value: string }).value);
  const headers = new Map([
    ["content-type", soapContentType(RESET)],
    ["authorization", authorization],
  ]);
  return {
    method: "POST",
    headers: { get: (name) => headers.get(name.toLowerCase()) ?? null },
    body: new ReadableStream({
      start(controller) {
        controller.enqueue(bytes);
        controller.close();
      },
    }),
  };
}

describe("a SOAP station", () => {
  it("POSTs its CALLs to the CSMS, with its headers and its From", async () => {
    const { session, sent } = station();
    const outcome = await call(session, "BootNotification", {
      chargePointVendor: "Example",
      chargePointModel: "A",
    });
    expect(outcome).toEqual({ ok: true, value: accepted });
    expect(sent[0]!.url).toBe(CSMS);
    expect(sent[0]!.init.headers.authorization).toBe("Basic cp1");
    expect(sent[0]!.request.addressing).toMatchObject({ from: OWN, to: CSMS });
  });

  it.each([
    ["a line feed in a value", { authorization: "Basic SECRET\nx" }],
    ["a NUL in a value", { authorization: "Basic SECRET\0" }],
    ["a value that is no byte string", { authorization: "Basic SECRET\u20ac" }],
    ["a name that is no token", { "SECRET name": "x" }],
  ])("fails a CALL as not transmitted for %s, which nothing quotes", async (_, headers) => {
    const { endpoint, session, sent } = station({ headers });
    const events: unknown[] = [];
    for (const type of EVERY_EVENT_TYPE) onEvent(endpoint, type, (event) => events.push(event));
    const outcome = await call(session, "Heartbeat", {});
    expect(outcome).toMatchObject({
      ok: false,
      error: {
        kind: "transport",
        cause: { name: "NotTransmittedError", message: "A header of the destination is not valid" },
      },
    });
    expect(sent).toEqual([]);
    expect(events.length).toBeGreaterThan(0);
    expectNoSecret([outcome, ...events], ["SECRET"]);
  });

  it("answers a request of its CSMS, authenticated first", async () => {
    const { session, handle } = station();
    onCall(session, "Reset", () => ({ status: "Accepted" }));
    const answer = await handle(resetRequest());
    expect(answer.status).toBe(200);
    expect(decodeSoap(dialect, answer.body, { role: "csms" })).toMatchObject({
      ok: true,
      value: { kind: "response", payload: { status: "Accepted" } },
    });
    expect((await handle(resetRequest("CP1", "Basic other"))).status).toBe(401);
    // Another station's request is refused by the channel.
    expect((await handle(resetRequest("CP2"))).status).toBe(400);
  });

  it("sends after its reply what a handler gives to afterReply", async () => {
    const { session, handle, sent } = station();
    const steps: string[] = [];
    onCall(session, "Reset", (_, { afterReply }) => {
      afterReply(async ({ kind }) => {
        steps.push(kind);
        const outcome = await call(session, "BootNotification", {
          chargePointVendor: "Example",
          chargePointModel: "A",
        });
        steps.push(`boot ${outcome.ok}`);
      });
      return { status: "Accepted" };
    });
    const answered = handle(resetRequest());
    expect((await answered).status).toBe(200);
    await expect.poll(() => steps).toEqual(["result", "boot true"]);
    expect(sent).toHaveLength(1);
  });

  it("has no frame to write or to claim", async () => {
    const { session, sent } = station();
    await expect(sendRaw(session as never, "<x/>")).rejects.toThrow(TypeError);
    expect(() => claimFrames(session as never, () => true)).toThrow(TypeError);
    expect(sent).toEqual([]);
  });

  it("answers 503 once closed, and its CALLs fail", async () => {
    const { session, handle, close } = station();
    close();
    close();
    expect((await handle(resetRequest())).status).toBe(503);
    const outcome = await call(session, "BootNotification", {
      chargePointVendor: "Example",
      chargePointModel: "A",
    });
    expect(outcome.ok).toBe(false);
  });

  it("answers 500 when authenticate throws", async () => {
    const { handle } = station({
      authenticate: () => {
        throw new Error("down");
      },
    });
    expect((await handle(resetRequest())).status).toBe(500);
  });

  it.each([
    [false, "invalid-response"],
    [true, "remote"],
  ])(
    "reads a Fault with CXF's default action as one only with soap.cxfFaults %s",
    async (cxfFaults, kind) => {
      const action = cxfFaultAction(dialect.services.csms, "BootNotification");
      const fetch: SoapFetch = (_url, init) => {
        const read = decodeSoap(dialect, init.body, { role: "csms" });
        const request = (read as { value: Request }).value;
        const fault = encodeSoapFault({
          code: "Sender",
          reason: "unknown",
          addressing: { relatesTo: request.addressing.messageId },
        });
        const body = (fault as { value: string }).value.replace(
          "http://www.w3.org/2005/08/addressing/soap/fault",
          action,
        );
        return Promise.resolve({
          status: 500,
          headers: {
            get: (name: string) => (name === "content-type" ? "application/soap+xml" : null),
          },
          body: new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(new TextEncoder().encode(body));
              controller.close();
            },
          }),
        });
      };
      const { session } = station({ fetch, soap: { cxfFaults } });
      const outcome = await call(session, "BootNotification", {
        chargePointVendor: "V",
        chargePointModel: "M",
      });
      expect(outcome.ok).toBe(false);
      expect((outcome as { error: { kind: string } }).error.kind).toBe(kind);
    },
  );

  it.each([
    [{ identity: "" }],
    [{ csmsUrl: "http://csms.example/" }],
    [{ csmsUrl: "https://u:p@csms.example/" }],
    [{ from: "ftp://cp1.example/" }],
    [{ authenticate: undefined }],
    [{ soap: { maxBytes: 0 } }],
    [{ soap: { requestMs: 0 } }],
    [{ soap: { requestMs: Number.NaN } }],
    [{ soap: { requestMs: Number.POSITIVE_INFINITY } }],
    [{ soap: { cxfFaults: "yes" } }],
  ])("refuses the options %j", (overrides) => {
    expect(() => station(overrides)).toThrow(TypeError);
  });

  it("calls through the global fetch by default, with no headers when none are given", async () => {
    const calls: [string, SoapFetchInit][] = [];
    const original = globalThis.fetch;
    globalThis.fetch = ((url: string, init: SoapFetchInit) => {
      calls.push([url, init]);
      return Promise.reject(new TypeError("offline"));
    }) as never;
    try {
      const { session } = createSoapStation({
        offers: [soap16],
        identity: "CP1",
        csmsUrl: CSMS,
        authenticate: () => undefined,
        notTransmitted: () => true,
        soap: { requestMs: 1000 },
      });
      const outcome = await call(session, "Heartbeat", {});
      expect(outcome).toMatchObject({ ok: false, error: { kind: "transport" } });
      expect(calls[0]![0]).toBe(CSMS);
      expect(calls[0]![1].headers.authorization).toBeUndefined();
    } finally {
      globalThis.fetch = original;
    }
  });

  it("takes http addresses with allowInsecureHttp, and goes without a From", async () => {
    const { session, sent } = station({
      csmsUrl: "http://csms.example/",
      from: undefined,
      allowInsecureHttp: true,
    });
    await call(session, "BootNotification", { chargePointVendor: "E", chargePointModel: "A" });
    expect(sent[0]!.url).toBe("http://csms.example/");
    expect(sent[0]!.request.addressing.from).toBeUndefined();
  });
});
