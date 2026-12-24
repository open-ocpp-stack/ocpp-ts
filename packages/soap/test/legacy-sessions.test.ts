// OCPP 1.2 and 1.5 sessions over SOAP (#55): a station and a CSMS of this
// package, wired to each other in memory, one version per endpoint.
import { describe, expect, it } from "vite-plus/test";
import type { Session } from "@open-ocpp-stack/ocpp-ts/rpc";
import { call, onCall } from "@open-ocpp-stack/ocpp-ts/rpc";
import { createVirtualTime } from "../../sdk/src/testing/index.js";
import type { SoapFetch } from "../src/channel.js";
import { decodeSoap } from "../src/index.js";
import { defineBindingOffer } from "@open-ocpp-stack/ocpp-ts/rpc/transport";
import { defineSoapOffer, dialectOfOffers } from "../src/offer.js";
import { createSoapCsms, createSoapStation } from "../src/transport.js";
import type { SoapHttpRequest, SoapHttpResponse } from "../src/transport.js";
import { dialect as dialect12 } from "../src/v12.js";
import { dialect as dialect15 } from "../src/v15.js";

const CSMS_URL = "https://csms.example/ocpp";
const STATION_URL = "https://cp1.example/ocpp";
const now = "2026-12-20T12:00:00Z";

const asRequest = (body: string, headers: Readonly<Record<string, string>>): SoapHttpRequest => ({
  method: "POST",
  headers: { get: (name) => headers[name.toLowerCase()] ?? null },
  body: new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(body));
      controller.close();
    },
  }),
});
const asResponse = (answer: SoapHttpResponse) => ({
  status: answer.status,
  headers: { get: (name: string) => answer.headers[name.toLowerCase()] ?? null },
  body: new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(answer.body));
      controller.close();
    },
  }),
});

/** A station and a CSMS of `version`, each one's fetch the other's handler; every body seen. */
type Of<V extends "1.2" | "1.5", R extends "station" | "csms"> = V extends "1.2"
  ? Session<"1.2", "soap", R>
  : Session<"1.5", "soap", R>;
function pair<const V extends "1.2" | "1.5">(version: V) {
  type Csms = Of<V, "csms">;
  const time = createVirtualTime();
  const wire: string[] = [];
  let csmsHandle!: (request: SoapHttpRequest) => Promise<SoapHttpResponse>;
  let stationHandle!: (request: SoapHttpRequest) => Promise<SoapHttpResponse>;
  const via =
    (handle: () => (request: SoapHttpRequest) => Promise<SoapHttpResponse>): SoapFetch =>
    async (_url, init) => {
      wire.push(init.body);
      const answer = await handle()(asRequest(init.body, init.headers));
      wire.push(answer.body);
      return asResponse(answer);
    };
  const sessions: unknown[] = [];
  // One offer of the version asked, each spelt with its own literal.
  const offers = () =>
    version === "1.2"
      ? ([defineSoapOffer({ version: "1.2" })] as const)
      : ([defineSoapOffer({ version: "1.5" })] as const);
  const csms = createSoapCsms({
    offers: offers(),
    clock: time.clock,
    scheduler: time.scheduler,
    authenticate: () => ({}),
    authorizeIdentity: () => true,
    acceptCallback: () => true,
    fetch: via(() => stationHandle),
    onSession: (session) => {
      sessions.push(session);
      const accepted = { status: "Accepted", currentTime: now, heartbeatInterval: 600 } as const;
      // The session's own version narrows it: each branch is typed by its version.
      if (session.version === "1.2") {
        onCall(session, "BootNotification", () => accepted);
        onCall(session, "MeterValues", () => ({}));
        onCall(session, "StopTransaction", () => ({}));
      } else {
        onCall(session, "BootNotification", () => accepted);
        onCall(session, "MeterValues", () => ({}));
        onCall(session, "StopTransaction", () => ({}));
      }
    },
  });
  csmsHandle = (request) => csms.handle(request);
  const station = createSoapStation({
    offers: offers(),
    identity: "CP1",
    csmsUrl: CSMS_URL,
    from: STATION_URL,
    authenticate: () => ({}),
    fetch: via(() => csmsHandle),
    clock: time.clock,
    scheduler: time.scheduler,
  });
  stationHandle = (request) => station.handle(request);
  return {
    time,
    csms,
    // The member of the session union for V: the offer above is of V.
    station: station.session as Of<"1.2" | "1.5", "station"> as Of<V, "station">,
    sessions: sessions as Csms[],
    wire,
  };
}

describe("an OCPP 1.2 SOAP session", () => {
  it("boots, and carries a RemoteStartTransaction of the 1.2 WSDL, without connectorId", async () => {
    const { station, sessions, wire } = pair("1.2");
    expect(station).toMatchObject({ version: "1.2", binding: "soap", role: "station" });
    const booted = await call(station, "BootNotification", {
      chargePointVendor: "Example",
      chargePointModel: "A",
    });
    expect(booted).toEqual({
      ok: true,
      value: { status: "Accepted", currentTime: now, heartbeatInterval: 600 },
    });
    expect(wire[0]).toContain('xmlns:o="urn://Ocpp/Cs/2010/08/"');
    expect(wire[1]).toContain(
      ">urn://Ocpp/Cs/2010/08/:CentralSystemService:BootNotificationResponse<",
    );
    const [csms] = sessions;
    expect(csms).toMatchObject({ version: "1.2", binding: "soap", role: "csms" });
    onCall(station, "RemoteStartTransaction", (payload) => {
      expect(payload).toEqual({ idTag: "TAG1" });
      return { status: "Accepted" };
    });
    const started = await call(csms!, "RemoteStartTransaction", { idTag: "TAG1" });
    expect(started).toEqual({ ok: true, value: { status: "Accepted" } });
    const sent = decodeSoap(dialect12, wire.at(-2)!, { role: "station" });
    expect(sent).toMatchObject({ ok: true, value: { payload: { idTag: "TAG1" } } });
  });
});

describe("an OCPP 1.5 SOAP session", () => {
  it("carries the meter values of a StopTransaction, with their attributes", async () => {
    const { station, wire } = pair("1.5");
    await call(station, "BootNotification", {
      chargePointVendor: "Example",
      chargePointModel: "A",
    });
    const stop = {
      transactionId: 42,
      idTag: "TAG1",
      timestamp: now,
      meterStop: 2000,
      transactionData: [
        {
          values: [
            {
              timestamp: now,
              value: [{ value: "2000", measurand: "Energy.Active.Import.Register", unit: "Wh" }],
            },
          ],
        },
      ],
    } as const;
    expect(await call(station, "StopTransaction", stop)).toEqual({ ok: true, value: {} });
    expect(wire.at(-2)).toContain(
      '<o:value measurand="Energy.Active.Import.Register" unit="Wh">2000</o:value>',
    );
    expect(decodeSoap(dialect15, wire.at(-2)!, { role: "csms" })).toMatchObject({
      ok: true,
      value: { action: "StopTransaction", payload: stop },
    });
  });
});

describe("one version per SOAP endpoint", () => {
  it("lasts three heartbeatInterval of a 1.2 or 1.5 BootNotification answer", async () => {
    for (const version of ["1.2", "1.5"] as const) {
      const { time, csms, station } = pair(version);
      // Both versions boot with the same payload.
      const booting = station as Session<"1.5", "soap", "station">;
      await call(booting, "BootNotification", { chargePointVendor: "E", chargePointModel: "A" });
      expect(csms.sessions()).toEqual(["CP1"]);
      await time.advance(30 * 60_000 - 1);
      expect(csms.sessions()).toEqual(["CP1"]);
      await time.advance(1);
      expect(csms.sessions()).toEqual([]);
    }
  });

  it("answers a message of another version ActionNotSupported", async () => {
    const twelve = pair("1.2");
    await call(twelve.station, "BootNotification", {
      chargePointVendor: "E",
      chargePointModel: "A",
    });
    const fifteen = pair("1.5");
    const answer = await fifteen.csms.handle(
      asRequest(twelve.wire[0]!, {
        "content-type": 'application/soap+xml; charset=utf-8; action="/BootNotification"',
      }),
    );
    expect(answer.status).toBe(400);
    expect(answer.body).toContain("ActionNotSupported");
    expect(fifteen.csms.sessions()).toEqual([]);
  });

  it("refuses an offer that defineSoapOffer did not create, and a second offer", () => {
    const base = {
      authenticate: () => ({}),
      authorizeIdentity: () => true,
      acceptCallback: () => true,
    };
    const forged = defineBindingOffer({
      version: "1.2",
      binding: "soap",
      check: () => undefined,
      actions: {
        station: Object.keys(dialect12.services.csms.operations),
        csms: Object.keys(dialect12.services.station.operations),
      },
    });
    expect(() => createSoapCsms({ ...base, offers: [forged] })).toThrow(
      new TypeError("A SOAP endpoint takes one offer, of defineSoapOffer"),
    );
    expect(() =>
      createSoapStation({
        offers: [forged],
        identity: "CP1",
        csmsUrl: CSMS_URL,
        authenticate: () => ({}),
      }),
    ).toThrow(new TypeError("A SOAP endpoint takes one offer, of defineSoapOffer"));
    const two = [defineSoapOffer({ version: "1.2" }), defineSoapOffer({ version: "1.5" })];
    expect(() => createSoapCsms({ ...base, offers: two as never })).toThrow(TypeError);
  });

  it("defines the frozen offers of 1.2 and 1.5, and refuses another version", () => {
    for (const version of ["1.2", "1.5"] as const) {
      const offer = defineSoapOffer({ version });
      expect(offer).toStrictEqual({ version, binding: "soap" });
      expect(Object.isFrozen(offer)).toBe(true);
    }
    for (const version of ["2.0.1", "1.6S", null]) {
      expect(() => defineSoapOffer({ version } as never)).toThrow(
        new TypeError("A SOAP offer is for OCPP 1.2, 1.5 or 1.6"),
      );
    }
    expect(defineSoapOffer({}).version).toBe("1.6");
    expect(() => dialectOfOffers(undefined)).toThrow(
      new TypeError("A SOAP endpoint takes one offer, of defineSoapOffer"),
    );
  });
});

/** The types an application sees: one version per endpoint, its own payloads. */
export function typed() {
  const station = createSoapStation({
    offers: [defineSoapOffer({ version: "1.2" })],
    identity: "CP1",
    csmsUrl: CSMS_URL,
    authenticate: () => ({}),
  });
  const session: Session<"1.2", "soap", "station"> = station.session;
  // @ts-expect-error The 1.2 SOAP session is no 1.6 one.
  const other: Session<"1.6", "soap", "station"> = station.session;
  createSoapCsms({
    offers: [defineSoapOffer({ version: "1.2" })],
    authenticate: () => ({}),
    authorizeIdentity: () => true,
    acceptCallback: () => true,
    onSession: (csms) => {
      // @ts-expect-error The 1.2 WSDL has no connectorId in RemoteStartTransaction.
      void call(csms, "RemoteStartTransaction", { idTag: "TAG1", connectorId: 1 });
      void call(csms, "RemoteStartTransaction", { idTag: "TAG1" });
    },
  });
  return [session, other];
}
