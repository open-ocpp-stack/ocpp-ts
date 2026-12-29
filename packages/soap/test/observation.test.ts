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
import { createSoapCsms, createSoapStation, defineSoapOffer } from "../src/transport.js";
import type { SoapHttpRequest } from "../src/transport.js";
import { writeRequest } from "../src/codec.js";
import { dialect as v15 } from "../src/v15.js";
import { dialect } from "../src/v16.js";

type Observed = Extract<SessionEvent, { type: "message-observed" }>;
const boot = { chargePointVendor: "Example", chargePointModel: "A" } as const;
const accepted = { status: "Accepted", currentTime: "2026-01-01T00:00:00Z", interval: 60 } as const;
const told = ({ type, sequence, at, ...rest }: Observed) => {
  void [type, sequence, at];
  return rest;
};
const textOf = (written: { ok: boolean; value?: string }): string => written.value!;
/** The ids that an envelope written by the SDK holds, read again from its text. */
const idsOf = (raw: string | undefined, role: "station" | "csms") => {
  const read = decodeSoap(dialect, raw!, { role });
  if (!read.ok) throw new Error(read.error.reason);
  const { messageId, relatesTo } = read.value.addressing as {
    readonly messageId?: string;
    readonly relatesTo?: string;
  };
  return { ...(messageId && { messageId }), ...(relatesTo && { relatesTo }) };
};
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
    // Not decoded: an unchecked request may be one that the codec refuses.
    const messageId = /<a:MessageID[^>]*>([^<]+)</.exec(init.body)![1]!;
    const { status, body, type } = reply(messageId);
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
const metered = (relatesTo: string) => ({
  status: 200,
  type: soapContentType(dialect.services.csms.operations.MeterValues!.response.action),
  body: textOf(
    encodeSoapResponse(dialect, {
      requester: "station",
      action: "MeterValues",
      payload: {},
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
      {
        ...of,
        direction: "outgoing",
        messageType: 2,
        raw: sent[0],
        addressing: idsOf(sent[0], "csms"),
        payload: boot,
      },
      {
        ...of,
        direction: "incoming",
        messageType: 3,
        raw: replies[0],
        addressing: { relatesTo: idsOf(sent[0], "csms").messageId },
        payload: accepted,
      },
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
      addressing: { relatesTo: "urn:other" },
      payload: accepted,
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
    const addressing = { messageId: expect.stringMatching(/^urn:uuid:/), relatesTo: "urn:a" };
    expect(trace()).toEqual([
      {
        ...base,
        direction: "incoming",
        messageType: 2,
        raw: nominal.raw,
        addressing: { messageId: "urn:a" },
        payload: { type: "Soft" },
        ...valid,
      },
      {
        ...base,
        direction: "outgoing",
        messageType: 3,
        raw: answer.body,
        addressing,
        payload: { status: "Accepted" },
        ...valid,
      },
    ]);

    const other = requestOf({ identity: "CP2" });
    const refused = await handle(other.request);
    expect(trace()).toEqual([
      {
        direction: "incoming",
        messageType: 2,
        action: "Reset",
        raw: other.raw,
        addressing: { messageId: "urn:a" },
        payload: { type: "Soft" },
        verdict: { kind: "refused" },
      },
      {
        direction: "outgoing",
        messageType: 4,
        action: "Reset",
        errorCode: "Sender",
        raw: refused.body,
        addressing: idsOf(refused.body, "csms"),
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

  it("are the messages that lack only what the WSDL requires", async () => {
    const replies = [metered, booted];
    const { session, handle, sent } = station((id) => replies.shift()!(id), "raw");
    const timestamp = "2026-01-01T00:00:00Z";
    const unsampled = { connectorId: 1, meterValue: [{ timestamp, sampledValue: [] }] };
    const empty = submitUnchecked(session, "MeterValues", unsampled);
    expect(empty.failure?.diagnostics).toMatchObject([
      { instancePath: "/meterValue/0/sampledValue", keyword: "minOccurs" },
    ]);
    await expect(empty.outcome).resolves.toEqual({ ok: true, value: {} });
    const absent = submitUnchecked(session, "BootNotification", { chargePointModel: "A" });
    expect(absent.failure?.diagnostics).toMatchObject([
      { instancePath: "/chargePointVendor", keyword: "minOccurs" },
    ]);
    await expect(absent.outcome).resolves.toMatchObject({ ok: true });
    expect(sent).toHaveLength(2);
    expect(JSON.stringify(sent[0])).toContain(
      `<o:meterValue><o:timestamp>${timestamp}</o:timestamp></o:meterValue>`,
    );
    expect(JSON.stringify(sent[1])).not.toContain("chargePointVendor");

    onCall(session, "Reset", () => uncheckedResponse({}));
    const answer = await handle(requestOf().request);
    expect(answer.status).toBe(200);
    expect(answer.body).not.toContain("status");

    // The strict functions refuse each: to read what was sent, to write it, and to call.
    const paths = ["/meterValue/0/sampledValue", "/chargePointVendor", "/status"];
    const read = [sent[0]!, sent[1]!, answer.body!].map((raw) =>
      decodeSoap(dialect, raw, { role: "csms" }),
    );
    expect(read).toMatchObject(
      paths.map((path) => ({ ok: false, error: { reason: "invalid-body", path } })),
    );
    const addressing = { messageId: "urn:a", to: "https://csms.example/ocpp" };
    const from = { sender: "station", chargeBoxIdentity: "CP1", addressing } as const;
    const written = [
      encodeSoapRequest(dialect, { ...from, action: "MeterValues", payload: unsampled as never }),
      encodeSoapRequest(dialect, {
        ...from,
        action: "BootNotification",
        payload: { chargePointModel: "A" } as never,
      }),
      encodeSoapResponse(dialect, {
        requester: "csms",
        action: "Reset",
        payload: {} as never,
        addressing: { relatesTo: "urn:a" },
      }),
    ];
    const error = { reason: "invalid-payload", constraint: "minOccurs" };
    expect(written).toMatchObject(paths.map((path) => ({ ok: false, error: { ...error, path } })));
    const strict = await call(session, "BootNotification", { chargePointModel: "A" } as never);
    expect(strict).toMatchObject({ ok: false, error: { kind: "invalid-payload" } });
    expect(sent).toHaveLength(2);
  });

  // `chargePointVendor` is missing from each.
  it.each([
    ["a value of another type", { chargePointModel: 1 }],
    ["an element that the WSDL has not", { chargePointModel: "A", other: 1 }],
    ["a text that XML cannot carry", { chargePointModel: "bell \u0007" }],
  ])("are not those that lack an element and have %s", async (_, payload) => {
    const { session, sent, trace } = station(booted, "raw");
    const refused = submitUnchecked(session, "BootNotification", payload);
    await expect(refused.outcome).resolves.toEqual({
      ok: false,
      error: { kind: "invalid-payload", failure: refused.failure },
    });
    expect(sent).toEqual([]);
    expect(trace()).toEqual([]);
  });

  it("are not a reply that lacks an element and has one that the WSDL has not", async () => {
    const { session, handle } = station(booted, "raw");
    onCall(session, "Reset", () => uncheckedResponse({ other: 1 }));
    const answer = await handle(requestOf().request);
    expect(answer.status).toBe(500);
    expect(answer.body).toContain("InternalError");
  });

  it("never lack a text, whose absence XML cannot tell from an empty one", () => {
    const written = writeRequest(
      v15,
      {
        sender: "station",
        action: "MeterValues",
        chargeBoxIdentity: "CP1",
        payload: {
          connectorId: 1,
          values: [{ timestamp: "2026-01-01T00:00:00Z", value: [{}] }],
        } as never,
        addressing: { messageId: "urn:a", to: "https://csms.example/ocpp" },
      },
      true,
    );
    const error = { path: "/values/0/value/0/value", constraint: "minOccurs" };
    expect(written).toMatchObject({ ok: false, error });
  });

  it("are the Faults that end a request without its reply", async () => {
    const { session, handle, trace } = station(booted, "raw");
    onCall(session, "Reset", () => new Promise(() => {}));
    const controller = new AbortController();
    const answer = handle(requestOf({ signal: controller.signal }).request);
    while (trace().length === 0) await new Promise<void>((resolve) => setImmediate(resolve));
    controller.abort();
    const fault = { direction: "outgoing", messageType: 4, errorCode: "Receiver", ...valid };
    const { body } = await answer;
    expect(trace()).toEqual([{ ...base, ...fault, raw: body, addressing: idsOf(body, "csms") }]);
  });

  it("have no envelope in the metadata, and are not told by default", async () => {
    const observed = station(booted, "metadata");
    await call(observed.session, "BootNotification", boot);
    await observed.handle(requestOf({ identity: "CP2" }).request);
    const seen = observed.trace();
    expect(seen).toHaveLength(4);
    expect(seen.some((event) => "raw" in event || "payload" in event)).toBe(false);
    // The ids are metadata.
    expect(seen.map(({ addressing }) => addressing)).toEqual([
      { messageId: expect.any(String) },
      { relatesTo: expect.any(String) },
      { messageId: "urn:a" },
      { messageId: expect.any(String), relatesTo: "urn:a" },
    ]);

    const silent = station(booted);
    await call(silent.session, "BootNotification", boot);
    await silent.handle(requestOf({ identity: "CP2" }).request);
    expect(silent.trace()).toEqual([]);
  });

  it("hold copies of the payloads, and the peer's ids cut beyond 512 characters", async () => {
    const { session, handle } = station(booted, "raw");
    const seen: Observed[] = [];
    onEvent(session, "message-observed", (event) => void seen.push(event));
    onCall(session, "Reset", (request) => {
      (request as { type: string }).type = "Hard";
      return { status: "Accepted" };
    });
    const messageId = `urn:${"x".repeat(509)}`;
    const answer = await handle(requestOf({ messageId }).request);
    const cut = `${messageId.slice(0, 512)}…`;
    expect(seen).toMatchObject([
      { addressing: { messageId: cut, cut: ["messageId"] }, payload: { type: "Soft" } },
      { addressing: { relatesTo: cut, cut: ["relatesTo"] } },
    ]);
    for (const { addressing, payload } of seen) {
      expect([addressing, payload].every(Object.isFrozen)).toBe(true);
    }
    // The answer has the whole id.
    expect(idsOf(answer.body, "csms").relatesTo).toBe(messageId);
  });

  it("have no ids nor payload when the codec refuses the envelope", async () => {
    const { session, trace } = station(() => ({ ...booted("urn:x"), body: "<not-soap/>" }), "raw");
    await call(session, "BootNotification", boot);
    const [, reply] = trace();
    expect(reply).toMatchObject({ raw: "<not-soap/>", verdict: { kind: "refused" } });
    expect(reply).not.toHaveProperty("addressing");
    expect(reply).not.toHaveProperty("payload");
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
      { direction: "incoming", raw, addressing: { messageId: "urn:a" }, payload: {} },
      { direction: "outgoing", raw: answer.body, addressing: { relatesTo: "urn:a" } },
    ]);
    csms.close();
  });
});
