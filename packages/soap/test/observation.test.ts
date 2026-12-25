// The messages that a SOAP endpoint observes (#428, ADR 0024): the envelopes of its
// session, the Faults that its channel writes by itself included.
import { describe, expect, it } from "vite-plus/test";
import { call, onCall, onEvent } from "@open-ocpp-stack/ocpp-ts/rpc";
import {
  submitUnchecked,
  uncheckedCallError,
  uncheckedResponse,
} from "@open-ocpp-stack/ocpp-ts/rpc/testing";
import type { SessionEvent } from "@open-ocpp-stack/ocpp-ts/rpc";
import { createVirtualTime } from "../../sdk/src/testing/index.js";
import type { SoapFetch } from "../src/channel.js";
import {
  decodeSoap,
  encodeSoapFault,
  encodeSoapRequest,
  encodeSoapResponse,
  soapContentType,
} from "../src/index.js";
import type { SoapMessage } from "../src/index.js";
import { createSoapCsms, createSoapStation, defineSoapOffer } from "../src/transport.js";
import type { SoapHttpRequest } from "../src/transport.js";
import { dialect } from "../src/v16.js";

type Observed = Extract<SessionEvent, { type: "message-observed" }>;
const boot = { chargePointVendor: "Example", chargePointModel: "A" } as const;
const accepted = { status: "Accepted", currentTime: "2026-01-01T00:00:00Z", interval: 60 } as const;
const told = ({ type, sequence, at, ...rest }: Observed) => {
  void [type, sequence, at];
  return rest;
};
const textOf = (written: { ok: boolean; value?: string }): string => written.value!;
const bodyOf = (text: string) => new Blob([text]).stream() as ReadableStream<Uint8Array>;

function requestOf(options: { identity?: string; messageId?: string; signal?: AbortSignal } = {}): {
  readonly raw: string;
  readonly request: SoapHttpRequest;
} {
  const { identity = "CP1", messageId = "urn:a", signal } = options;
  const raw = textOf(
    encodeSoapRequest(dialect, {
      sender: "csms",
      action: "Reset",
      chargeBoxIdentity: identity,
      payload: { type: "Soft" },
      addressing: { messageId, to: "https://cp1.example/ocpp" },
    }),
  );
  const type = soapContentType(dialect.services.station.operations.Reset!.request.action);
  const headers = { get: (name: string) => (name === "content-type" ? type : null) };
  return {
    raw,
    request: { method: "POST", headers, body: bodyOf(raw), ...(signal && { signal }) },
  };
}

function station(
  reply: (messageId: string) => { status: number; body: string; type: string },
  observation?: "metadata" | "raw",
) {
  const time = createVirtualTime();
  const sent: string[] = [];
  const replies: string[] = [];
  const fetch: SoapFetch = (_, init) => {
    sent.push(init.body);
    const read = decodeSoap(dialect, init.body, { role: "csms" });
    const { addressing } = (read as { value: Extract<SoapMessage, { kind: "request" }> }).value;
    const { status, body, type } = reply(addressing.messageId);
    replies.push(body);
    const headers = { get: (name: string) => (name === "content-type" ? type : null) };
    return Promise.resolve({ status, headers, body: bodyOf(body) });
  };
  const created = createSoapStation({
    offers: [defineSoapOffer()],
    identity: "CP1",
    csmsUrl: "https://csms.example/ocpp",
    authenticate: () => true,
    fetch,
    scheduler: time.scheduler,
    ...(observation && { observation }),
  });
  const seen: Observed[] = [];
  onEvent(created.session, "message-observed", (event) => void seen.push(event));
  return { ...created, sent, replies, time, trace: () => seen.splice(0).map(told) };
}

const booted = (relatesTo: string) => ({
  status: 200,
  type: soapContentType(dialect.services.csms.operations.BootNotification!.response.action),
  body: textOf(
    encodeSoapResponse(dialect, {
      requester: "station",
      action: "BootNotification",
      payload: accepted,
      addressing: { relatesTo },
    }),
  ),
});
const valid = { verdict: { kind: "valid" } };
const base = { messageId: expect.any(String), action: "Reset" };

describe("the messages of a SOAP endpoint", () => {
  it("are the envelopes of a CALL and of its response", async () => {
    const { session, sent, replies, trace } = station(booted, "raw");
    await call(session, "BootNotification", boot);
    const of = { ...base, action: "BootNotification", ...valid };
    expect(trace()).toEqual([
      { ...of, direction: "outgoing", messageType: 2, raw: sent[0] },
      { ...of, direction: "incoming", messageType: 3, raw: replies[0] },
    ]);
  });

  it("are the envelopes of a refused response and of a Fault", async () => {
    const other = station(() => booted("urn:other"), "raw");
    await call(other.session, "BootNotification", boot);
    expect(other.trace()[1]).toEqual({
      ...base,
      direction: "incoming",
      messageType: 3,
      action: "BootNotification",
      raw: other.replies[0],
      verdict: { kind: "refused", reason: "invalid-payload" },
    });

    const action = "http://www.w3.org/2005/08/addressing/soap/fault";
    const faulty = station(
      (relatesTo) => ({
        status: 500,
        type: soapContentType(action),
        body: textOf(
          encodeSoapFault({ code: "Receiver", reason: "Down", action, addressing: { relatesTo } }),
        ),
      }),
      "raw",
    );
    await call(faulty.session, "BootNotification", boot);
    expect(faulty.trace()[1]).toMatchObject({
      direction: "incoming",
      messageType: 4,
      errorCode: "Receiver",
      raw: faulty.replies[0],
      ...valid,
    });
  });

  it("are followed by the end of a CALL whose exchange had no reply", async () => {
    const lost = station(() => ({ status: 502, body: "down", type: "text/plain" }));
    const unsent = station(() => {
      throw new Error("no route");
    });
    for (const [{ session }, sent] of [
      [lost, "unknown"],
      [unsent, "no"],
    ] as const) {
      const ends: SessionEvent[] = [];
      onEvent(session, "unanswered-call", (event) => void ends.push(event));
      await call(session, "BootNotification", boot);
      expect(ends).toMatchObject([{ action: "BootNotification", sent, reason: "transport" }]);
    }
  });

  it("are a request and what answers it, by the session or by the channel", async () => {
    const { session, handle, trace } = station(booted, "raw");
    onCall(session, "Reset", () => ({ status: "Accepted" }));
    const nominal = requestOf();
    const answer = await handle(nominal.request);
    expect(trace()).toEqual([
      { ...base, direction: "incoming", messageType: 2, raw: nominal.raw, ...valid },
      { ...base, direction: "outgoing", messageType: 3, raw: answer.body, ...valid },
    ]);

    const other = requestOf({ identity: "CP2" });
    const refused = await handle(other.request);
    expect(trace()).toEqual([
      {
        direction: "incoming",
        messageType: 2,
        action: "Reset",
        raw: other.raw,
        verdict: { kind: "refused" },
      },
      {
        direction: "outgoing",
        messageType: 4,
        action: "Reset",
        errorCode: "Sender",
        raw: refused.body,
        ...valid,
      },
    ]);
  });

  it("are the replies that are not checked, when an envelope can carry them", async () => {
    const { session, handle, trace } = station(booted, "raw");
    const replies = [
      uncheckedResponse({ status: "Perhaps" }),
      uncheckedCallError("Custom"),
      uncheckedResponse({ status: "Accepted", other: 1 }),
    ];
    onCall(session, "Reset", () => replies.shift()!);
    const answers: string[] = [];
    for (const messageId of ["urn:a", "urn:b", "urn:c"]) {
      answers.push((await handle(requestOf({ messageId }).request)).body!);
    }
    expect(answers[0]).toContain("Perhaps");
    expect(answers[1]).toContain("Custom");
    // An element that the WSDL has not: InternalError, as for any response.
    expect(answers[2]).toContain("InternalError");
    const outgoing = trace().filter(({ direction }) => direction === "outgoing");
    const failure = { diagnostics: [{ instancePath: "/status", keyword: "enumeration" }] };
    expect(outgoing).toMatchObject([
      { ...base, messageType: 3, verdict: { kind: "tolerated", failure } },
      { ...base, messageType: 4, errorCode: "Custom", ...valid },
      { ...base, messageType: 4, errorCode: "InternalError", ...valid },
    ]);
  });

  it("are not the requests that no envelope can carry, whose operation has the failure", async () => {
    const { session, sent } = station(booted, "raw");
    const refused = submitUnchecked(session, "BootNotification", { ...boot, other: 1 });
    expect(refused.failure).toMatchObject({ action: "BootNotification", kind: "request" });
    await expect(refused.outcome).resolves.toEqual({
      ok: false,
      error: { kind: "invalid-payload", failure: refused.failure },
    });
    expect(sent).toEqual([]);
    const carried = submitUnchecked(session, "BootNotification", {
      ...boot,
      chargePointModel: "x".repeat(21),
    });
    expect(carried.failure?.diagnostics).toMatchObject([{ keyword: "maxLength" }]);
    await expect(carried.outcome).resolves.toMatchObject({ ok: true });
    expect(sent).toHaveLength(1);
  });

  it("are the Faults that end a request without its reply", async () => {
    const { session, handle, trace } = station(booted, "raw");
    onCall(session, "Reset", () => new Promise(() => {}));
    const controller = new AbortController();
    const answer = handle(requestOf({ signal: controller.signal }).request);
    while (trace().length === 0) await new Promise<void>((resolve) => setImmediate(resolve));
    controller.abort();
    const fault = { direction: "outgoing", messageType: 4, errorCode: "Receiver", ...valid };
    expect(trace()).toEqual([{ ...base, ...fault, raw: (await answer).body }]);
  });

  it("have no envelope in the metadata, and are not told by default", async () => {
    const observed = station(booted, "metadata");
    await call(observed.session, "BootNotification", boot);
    await observed.handle(requestOf({ identity: "CP2" }).request);
    const seen = observed.trace();
    expect(seen).toHaveLength(4);
    expect(seen.some((event) => "raw" in event)).toBe(false);

    const silent = station(booted);
    await call(silent.session, "BootNotification", boot);
    await silent.handle(requestOf({ identity: "CP2" }).request);
    expect(silent.trace()).toEqual([]);
  });

  it("are told by a CSMS too", async () => {
    const seen: ReturnType<typeof told>[] = [];
    const csms = createSoapCsms({
      offers: [defineSoapOffer()],
      observation: "raw",
      authenticate: () => true,
      authorizeIdentity: () => true,
      acceptCallback: () => true,
      onSession(session) {
        onEvent(session, "message-observed", (event) => void seen.push(told(event)));
        onCall(session, "Heartbeat", () => ({ currentTime: "2026-01-01T00:00:00Z" }));
      },
    });
    const raw = textOf(
      encodeSoapRequest(dialect, {
        sender: "station",
        action: "Heartbeat",
        chargeBoxIdentity: "CP1",
        payload: {},
        addressing: { messageId: "urn:a", to: "https://csms.example/ocpp" },
      }),
    );
    const type = soapContentType(dialect.services.csms.operations.Heartbeat!.request.action);
    const answer = await csms.handle({
      method: "POST",
      headers: { get: (name) => (name === "content-type" ? type : null) },
      body: bodyOf(raw),
    });
    expect(seen).toMatchObject([
      { direction: "incoming", raw },
      { direction: "outgoing", raw: answer.body },
    ]);
    csms.close();
  });
});
