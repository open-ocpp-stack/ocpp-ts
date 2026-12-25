// The offer of an OCPP-S session (ADR 0020): its payloads checked by the WSDL in
// both directions, never by the OCPP-J schemas, on a CSMS and a station.
import { defineSoapOffer } from "../src/offer.js";
import type { SoapOfferOf } from "@open-ocpp-stack/ocpp-ts/rpc/transport";
import { describe, expect, it } from "vite-plus/test";
import { call, onCall } from "@open-ocpp-stack/ocpp-ts/rpc";
import { defineDataTransfer } from "@open-ocpp-stack/ocpp-ts/validation";
import { createVirtualTime } from "../../sdk/src/testing/index.js";
import type { SoapFetch, SoapFetchInit, SoapFetchResponse } from "../src/channel.js";
import {
  decodeSoap,
  encodeSoapRequest,
  encodeSoapResponse,
  soapContentType,
} from "../src/index.js";
import type { SoapMessage } from "../src/index.js";
import { createSoapCsms, createSoapStation } from "../src/transport.js";
import type { SoapCsmsOptions, SoapHttpRequest } from "../src/transport.js";
import { dialect } from "../src/v16.js";

const STATION = "https://cp1.example/ocpp";
const boot = { chargePointVendor: "Example", chargePointModel: "A" } as const;
const accepted = {
  status: "Accepted",
  currentTime: "2026-01-01T00:00:00Z",
  interval: 600,
} as const;

let ids = 0;
/** A station's request of `action`, as written on the wire. */
function request(action: string, payload: unknown): SoapHttpRequest {
  ids += 1;
  const written = encodeSoapRequest(dialect, {
    sender: "station",
    action: action as "Heartbeat",
    chargeBoxIdentity: "CP1",
    payload: payload as never,
    addressing: {
      to: "https://csms.example/ocpp",
      messageId: `urn:uuid:00000000-0000-4000-8000-${String(ids).padStart(12, "0")}`,
      from: STATION,
    },
  });
  if (!written.ok) throw new Error(`not encoded: ${JSON.stringify(written.error)}`);
  const bytes = new TextEncoder().encode(written.value);
  const type = soapContentType(dialect.services.csms.operations[action]!.request.action);
  return {
    method: "POST",
    headers: { get: (name) => (name.toLowerCase() === "content-type" ? type : null) },
    body: new ReadableStream({
      start(controller) {
        controller.enqueue(bytes);
        controller.close();
      },
    }),
  };
}

/** The station's answer to the CSMS's request in `init`. */
function reply(action: string, payload: unknown) {
  return ({ init }: { init: SoapFetchInit }): SoapFetchResponse => {
    const asked = decodeSoap(dialect, init.body, { role: "station" });
    const { messageId } = (asked as { value: Extract<SoapMessage, { kind: "request" }> }).value
      .addressing;
    const body = encodeSoapResponse(dialect, {
      requester: "csms",
      action: action as "Reset",
      payload: payload as never,
      addressing: { relatesTo: messageId },
    });
    if (!body.ok) throw new Error("not encoded");
    const bytes = new TextEncoder().encode(body.value);
    const type = soapContentType(dialect.services.station.operations[action]!.response.action);
    return {
      status: 200,
      headers: { get: (name) => (name.toLowerCase() === "content-type" ? type : null) },
      body: new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(bytes);
          controller.close();
        },
      }),
    };
  };
}

type Session = Parameters<
  NonNullable<SoapCsmsOptions<readonly [ReturnType<typeof defineSoapOffer<"1.6">>]>["onSession"]>
>[0];

/** A booted CSMS session whose station the test plays. */
async function booted(offer = defineSoapOffer()) {
  const time = createVirtualTime();
  const answers: ((sent: { init: SoapFetchInit }) => SoapFetchResponse)[] = [];
  const sent: SoapFetchInit[] = [];
  const fetch: SoapFetch = (_, init) => {
    sent.push(init);
    const answer = answers.shift();
    return answer
      ? Promise.resolve(answer({ init }))
      : new Promise((_resolve, reject) =>
          init.signal.addEventListener("abort", () => reject(init.signal.reason)),
        );
  };
  const received: unknown[] = [];
  let session!: Session;
  const server = createSoapCsms({
    offers: [offer],
    clock: time.clock,
    scheduler: time.scheduler,
    authenticate: () => ({}),
    authorizeIdentity: () => true,
    acceptCallback: () => true,
    fetch,
    onSession: (given) => {
      session = given;
      onCall(given, "BootNotification", () => accepted);
      onCall(given, "MeterValues", (payload) => (received.push(payload), {}));
      onCall(given, "DataTransfer", () => ({ status: "Accepted" }));
    },
  });
  expect((await server.handle(request("BootNotification", boot))).status).toBe(200);
  /** What the CSMS answers the station's request: its status and decoded body. */
  const send = async (action: string, payload: unknown) => {
    const answer = await server.handle(request(action, payload));
    const decoded = decodeSoap(dialect, answer.body, { role: "station" });
    return { status: answer.status, message: decoded.ok ? decoded.value : undefined };
  };
  return { session, send, answers, sent, received };
}

const faultOf = (message: SoapMessage | undefined) =>
  (message as Extract<SoapMessage, { kind: "fault" }>).fault;

describe("defineSoapOffer", () => {
  it("defines the frozen SOAP offer of 1.6", () => {
    const offer = defineSoapOffer();
    expect(offer).toStrictEqual({ version: "1.6", binding: "soap" });
    expect(Object.isFrozen(offer)).toBe(true);
  });

  it.each([
    ["no object", null, "The options of a SOAP offer must be an object"],
    ["schemas", { schemas: {} }, 'A SOAP offer takes no "schemas" option (ADR 0020)'],
    [
      "a compatibility",
      { compatibility: {} },
      'A SOAP offer takes no "compatibility" option (ADR 0020)',
    ],
    [
      "vendor actions",
      { extensions: { actions: [] } },
      "A binding offer takes a DataTransfer registry only",
    ],
  ])("refuses %s", (_, options, message) => {
    expect(() => defineSoapOffer(options as never)).toThrow(new TypeError(message));
  });

  it("is of the version its type names, which it is given whenever that is not 1.6 (#391)", () => {
    expect(defineSoapOffer().version).toBe("1.6");
    expect(defineSoapOffer({}).version).toBe("1.6");
    expect(defineSoapOffer({ version: "1.6" }).version).toBe("1.6");
    expect(defineSoapOffer<"1.2">({ version: "1.2" }).version).toBe("1.2");
    expect(defineSoapOffer<"1.5">({ version: "1.5" }).version).toBe("1.5");
    expect(defineSoapOffer<"1.6">().version).toBe("1.6");
    expect(defineSoapOffer<"1.6">({}).version).toBe("1.6");
    expect(offerTypes()).toHaveLength(9);
  });
});

/** The type of each offer is that of the version it is created with (#391). */
function offerTypes() {
  const defaulted: SoapOfferOf<"1.6"> = defineSoapOffer();
  const empty: SoapOfferOf<"1.6"> = defineSoapOffer({});
  const named16: SoapOfferOf<"1.6"> = defineSoapOffer<"1.6">();
  const empty16: SoapOfferOf<"1.6"> = defineSoapOffer<"1.6">({});
  const named: SoapOfferOf<"1.2"> = defineSoapOffer<"1.2">({ version: "1.2" });
  // @ts-expect-error A 1.2 offer is given its version: without it, it would be 1.6.
  const unnamed = () => defineSoapOffer<"1.2">();
  // @ts-expect-error Nor is an empty object enough.
  const emptied = () => defineSoapOffer<"1.5">({});
  // @ts-expect-error The version given is the version the type names.
  const other = () => defineSoapOffer<"1.2">({ version: "1.6" });
  // @ts-expect-error A defaulted offer is no 1.2 one.
  const wrong: SoapOfferOf<"1.2"> = defineSoapOffer();
  return [defaulted, empty, named16, empty16, named, unnamed, emptied, other, wrong];
}

describe("a SOAP CSMS session", () => {
  it("accepts a MeterValues.req without meterValue, which OCPP-S allows and OCPP-J does not", async () => {
    const { send, received } = await booted();
    const { status } = await send("MeterValues", { connectorId: 1 });
    expect(status).toBe(200);
    expect(received).toEqual([{ connectorId: 1 }]);
  });

  it("refuses the unit Celcius, which only the JSON schema has, with a Sender Fault", async () => {
    const { send, received } = await booted();
    const meterValue = [
      { timestamp: "2026-01-01T00:00:00Z", sampledValue: [{ value: "1", unit: "Celcius" }] },
    ];
    const { status, message } = await send("MeterValues", { connectorId: 1, meterValue });
    expect(status).toBe(400);
    expect(faultOf(message)).toMatchObject({
      code: "Sender",
      reasons: [expect.objectContaining({ text: "PropertyConstraintViolation" })],
    });
    expect(received).toEqual([]);
  });

  it("applies the DataTransfer registry after the WSDL", async () => {
    const data = {
      $schema: "http://json-schema.org/draft-06/schema#",
      type: "string",
      enum: ["ok"],
    };
    const offer = defineSoapOffer({
      extensions: { dataTransfer: [defineDataTransfer({ vendorId: "V", request: data })] },
    });
    const { send } = await booted(offer);
    expect((await send("DataTransfer", { vendorId: "V", data: "ok" })).status).toBe(200);
    const refused = await send("DataTransfer", { vendorId: "V", data: "no" });
    expect(refused.status).toBe(400);
    expect(faultOf(refused.message)).toMatchObject({
      code: "Sender",
      reasons: [expect.objectContaining({ text: "PropertyConstraintViolation" })],
    });
  });

  it("sends a relative anyURI location, which format uri refuses", async () => {
    const { session, answers } = await booted();
    answers.push(reply("GetDiagnostics", {}));
    expect(await call(session, "GetDiagnostics", { location: "logs/cp1" })).toEqual({
      ok: true,
      value: {},
    });
  });

  it.each([
    [
      "an empty chargingSchedulePeriod",
      {
        connectorId: 1,
        csChargingProfiles: {
          chargingProfileId: 1,
          stackLevel: 0,
          chargingProfilePurpose: "TxDefaultProfile",
          chargingProfileKind: "Absolute",
          chargingSchedule: { chargingRateUnit: "W", chargingSchedulePeriod: [] },
        },
      },
      "/csChargingProfiles/chargingSchedule/chargingSchedulePeriod",
      "minOccurs",
      "OccurenceConstraintViolation",
    ],
    [
      "a limit past its fractionDigits",
      {
        connectorId: 1,
        csChargingProfiles: {
          chargingProfileId: 1,
          stackLevel: 0,
          chargingProfilePurpose: "TxDefaultProfile",
          chargingProfileKind: "Absolute",
          chargingSchedule: {
            chargingRateUnit: "W",
            chargingSchedulePeriod: [{ startPeriod: 0, limit: 0.25 }],
          },
        },
      },
      "/csChargingProfiles/chargingSchedule/chargingSchedulePeriod/0/limit",
      "fractionDigits",
      "PropertyConstraintViolation",
    ],
    [
      "an integer past xsd:int",
      { connectorId: 2 ** 31 },
      "/connectorId",
      "type",
      "TypeConstraintViolation",
    ],
  ])(
    "refuses to send %s as invalid-payload, never transport",
    async (_, payload, path, keyword, code) => {
      const { session, sent } = await booted();
      const action =
        "connectorId" in payload && !("csChargingProfiles" in payload)
          ? "UnlockConnector"
          : "SetChargingProfile";
      const outcome = await call(session, action as "SetChargingProfile", payload as never);
      expect(outcome).toMatchObject({
        ok: false,
        error: {
          kind: "invalid-payload",
          failure: { code, diagnostics: [{ instancePath: path, keyword, code }] },
        },
      });
      expect(sent).toEqual([]);
    },
  );

  it("refuses to send an RFC 3339 date-time that is no xsd:dateTime", async () => {
    const { session, sent } = await booted();
    const outcome = await call(session, "ReserveNow", {
      connectorId: 1,
      expiryDate: "2026-01-01t00:00:00z",
      idTag: "T",
      reservationId: 1,
    });
    expect(outcome).toMatchObject({
      ok: false,
      error: { kind: "invalid-payload", failure: { code: "TypeConstraintViolation" } },
    });
    expect(sent).toEqual([]);
  });

  it("is refused a CALLRESULT the WSDL refuses, as invalid-response", async () => {
    const { session, answers } = await booted();
    // Valid XML for the codec; the enumeration is the WSDL's facet, checked by the session.
    answers.push(reply("Reset", { status: "Maybe" }));
    expect(await call(session, "Reset", { type: "Soft" })).toMatchObject({
      ok: false,
      error: { kind: "invalid-response", failure: { code: "PropertyConstraintViolation" } },
    });
  });
});

/** A body of `text` with the SOAP 1.2 media type of `action`. */
function soapBody(text: string, action: string) {
  const bytes = new TextEncoder().encode(text);
  const type = soapContentType(action);
  return {
    headers: { get: (name: string) => (name.toLowerCase() === "content-type" ? type : null) },
    body: new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(bytes);
        controller.close();
      },
    }),
  };
}

/** A station session whose CSMS the test plays: it answers each CALL with `answers`. */
function station() {
  const time = createVirtualTime();
  const answers: Record<string, unknown> = { MeterValues: {}, BootNotification: accepted };
  const sent: SoapMessage[] = [];
  const fetch: SoapFetch = (_, init) => {
    const read = decodeSoap(dialect, init.body, { role: "csms" });
    const asked = (read as { value: Extract<SoapMessage, { kind: "request" }> }).value;
    sent.push(asked);
    const { action } = asked;
    const body = encodeSoapResponse(dialect, {
      requester: "station",
      action: action as "Heartbeat",
      payload: answers[action] as never,
      addressing: { relatesTo: asked.addressing.messageId },
    });
    if (!body.ok) throw new Error("not encoded");
    const response = dialect.services.csms.operations[action]!.response.action;
    return Promise.resolve({ status: 200, ...soapBody(body.value, response) });
  };
  const created = createSoapStation({
    offers: [defineSoapOffer()],
    identity: "CP1",
    csmsUrl: "https://csms.example/ocpp",
    from: STATION,
    authenticate: () => ({}),
    fetch,
    clock: time.clock,
    scheduler: time.scheduler,
  });
  /** What the station answers the CSMS's request, as written, edited by `edit`. */
  const ask = async (action: string, payload: unknown, edit = (text: string) => text) => {
    ids += 1;
    const written = encodeSoapRequest(dialect, {
      sender: "csms",
      action: action as "Reset",
      chargeBoxIdentity: "CP1",
      payload: payload as never,
      addressing: { messageId: `urn:uuid:${ids}`, to: STATION },
    });
    if (!written.ok) throw new Error(`not encoded: ${JSON.stringify(written.error)}`);
    const operation = dialect.services.station.operations[action]!.request.action;
    const answer = await created.handle({
      method: "POST",
      ...soapBody(edit(written.value), operation),
    });
    const decoded = decodeSoap(dialect, answer.body, { role: "csms" });
    return { status: answer.status, message: decoded.ok ? decoded.value : undefined };
  };
  return { session: created.session, ask, answers, sent };
}

const schedule = {
  chargingRateUnit: "W",
  chargingSchedulePeriod: [{ startPeriod: 0, limit: 16 }],
} as const;

describe("a SOAP station session", () => {
  it("sends a MeterValues.req without meterValue, which OCPP-S allows", async () => {
    const { session, sent } = station();
    expect(await call(session, "MeterValues", { connectorId: 1 })).toEqual({ ok: true, value: {} });
    expect(sent[0]).toMatchObject({ action: "MeterValues", payload: { connectorId: 1 } });
  });

  it("refuses to send an empty required list as invalid-payload, and POSTs nothing", async () => {
    const { session, sent } = station();
    const meterValue = [{ timestamp: "2026-01-01T00:00:00Z", sampledValue: [] }];
    const outcome = await call(session, "MeterValues", { connectorId: 1, meterValue } as never);
    expect(outcome).toMatchObject({
      ok: false,
      error: {
        kind: "invalid-payload",
        failure: {
          code: "OccurenceConstraintViolation",
          diagnostics: [{ instancePath: "/meterValue/0/sampledValue", keyword: "minOccurs" }],
        },
      },
    });
    expect(sent).toEqual([]);
  });

  it("is refused a CALLRESULT the WSDL refuses, as invalid-response", async () => {
    const { session, answers } = station();
    answers.BootNotification = { ...accepted, status: "Maybe" };
    expect(await call(session, "BootNotification", boot)).toMatchObject({
      ok: false,
      error: { kind: "invalid-response", failure: { code: "PropertyConstraintViolation" } },
    });
  });

  it("hands its handler a request of the WSDL, and refuses one that breaks it", async () => {
    const { session, ask } = station();
    const received: unknown[] = [];
    onCall(session, "SetChargingProfile", (request) => {
      received.push(request.csChargingProfiles.chargingSchedule.chargingSchedulePeriod[0]);
      return { status: "Accepted" };
    });
    const profile = {
      connectorId: 1,
      csChargingProfiles: {
        chargingProfileId: 1,
        stackLevel: 0,
        chargingProfilePurpose: "TxDefaultProfile",
        chargingProfileKind: "Absolute",
        chargingSchedule: schedule,
      },
    };
    expect((await ask("SetChargingProfile", profile)).status).toBe(200);
    expect(received).toEqual([{ startPeriod: 0, limit: 16 }]);
    // A limit with two fraction digits: XML the codec reads, a facet the WSDL refuses.
    const refused = await ask("SetChargingProfile", profile, (text) =>
      text.replace(/>16(\.0)?</, ">16.25<"),
    );
    expect(refused.status).toBe(400);
    expect(faultOf(refused.message)).toMatchObject({ code: "Sender" });
    expect(received).toHaveLength(1);
  });

  it("answers InternalError, a Receiver Fault, for a handler's answer the WSDL refuses", async () => {
    const { session, ask } = station();
    onCall(session, "GetCompositeSchedule", () => ({
      status: "Accepted",
      chargingSchedule: { chargingRateUnit: "W", chargingSchedulePeriod: [] } as never,
    }));
    const answered = await ask("GetCompositeSchedule", { connectorId: 1, duration: 60 });
    expect(answered.status).toBe(500);
    expect(faultOf(answered.message)).toMatchObject({
      code: "Receiver",
      reasons: [expect.objectContaining({ text: "InternalError" })],
    });
  });
});
