// The OCPP 1.2 and 1.5 dialects against messages other implementations wrote
// from the pinned WSDLs (#55): golden/legacy/README.md says which produced
// each. The codec must read every one and write the same body.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vite-plus/test";
import {
  decodeSoap,
  encodeSoapRequest,
  encodeSoapResponse,
  type SoapDialect,
} from "../src/index.js";
import { dialect as dialect12 } from "../src/v12.js";
import { dialect as dialect15 } from "../src/v15.js";

const golden = (name: string) =>
  readFileSync(new URL(`golden/legacy/${name}`, import.meta.url), "utf8");

/**
 * The body of an envelope with every prefix and namespace declaration taken
 * out: both writers put the whole body in the service's namespace, which the
 * decoding checks, so what is left is the elements, attributes and text.
 */
function bodyOf(envelope: string): string {
  const body = /<(?:[\w-]+:)?Body>(.*)<\/(?:[\w-]+:)?Body>/s.exec(envelope)?.[1];
  if (body === undefined) throw new Error("no body");
  return body.replace(/ xmlns(?::[\w-]+)?="[^"]*"/g, "").replace(/<(\/?)[\w-]+:/g, "<$1");
}

const requests = [
  {
    file: "v12-remote-start-transaction-request.cxf.xml",
    dialect: dialect12,
    role: "station",
    sender: "csms",
    action: "RemoteStartTransaction",
    payload: { idTag: "TAG1" },
  },
  {
    file: "v15-meter-values-request.cxf.xml",
    dialect: dialect15,
    role: "csms",
    sender: "station",
    action: "MeterValues",
    payload: {
      connectorId: 1,
      transactionId: 42,
      values: [
        {
          timestamp: "2026-12-20T12:00:00Z",
          value: [
            {
              value: "1234.5",
              context: "Sample.Clock",
              format: "Raw",
              measurand: "Energy.Active.Import.Register",
              location: "Outlet",
              unit: "Wh",
            },
            { value: "7" },
          ],
        },
      ],
    },
  },
  {
    file: "v15-stop-transaction-request.cxf.xml",
    dialect: dialect15,
    role: "csms",
    sender: "station",
    action: "StopTransaction",
    payload: {
      transactionId: 42,
      idTag: "TAG1",
      timestamp: "2026-12-20T12:00:00Z",
      meterStop: 2000,
      transactionData: ["1000", "2000"].map((reading) => ({
        values: [
          {
            timestamp: "2026-12-20T12:00:00Z",
            value: [{ value: reading, measurand: "Energy.Active.Import.Register", unit: "Wh" }],
          },
        ],
      })),
    },
  },
] as const;

describe("requests other implementations wrote", () => {
  for (const { file, dialect, role, sender, action, payload } of requests) {
    it(`reads ${file} and writes the same body`, () => {
      const text = golden(file);
      const read = decodeSoap(dialect as SoapDialect, text, { role });
      expect(read).toMatchObject({
        ok: true,
        value: { kind: "request", action, sender, chargeBoxIdentity: "CP1", payload },
      });
      if (!read.ok || read.value.kind !== "request") return;
      expect(read.value.payload).toEqual(payload);
      const written = encodeSoapRequest(dialect as SoapDialect, {
        sender,
        action: action as never,
        chargeBoxIdentity: "CP1",
        payload: payload as never,
        addressing: { messageId: "urn:uuid:1", to: "http://csms.example/ocpp" },
      });
      if (!written.ok) throw new Error(JSON.stringify(written.error));
      expect(bodyOf(written.value)).toBe(bodyOf(text));
    });
  }
});

// The OCPP 1.2 WSDLs declare no response action, and the stacks derive two:
// "/" without the WSDL, ":" with it (golden/legacy/README.md). The codec
// writes the ":" one and reads both, each for its own operation only.
const responses = {
  "v12-authorize-response.steve.xml":
    "urn://Ocpp/Cs/2010/08/CentralSystemService/AuthorizeResponse",
  "v12-authorize-response.cxf-sei.xml":
    "urn://Ocpp/Cs/2010/08/CentralSystemService/AuthorizeResponse",
  "v12-authorize-response.cxf-wsdl.xml":
    "urn://Ocpp/Cs/2010/08/:CentralSystemService:AuthorizeResponse",
  "v12-authorize-response.metro.xml":
    "urn://Ocpp/Cs/2010/08/:CentralSystemService:AuthorizeResponse",
} as const;
const CANONICAL = "urn://Ocpp/Cs/2010/08/:CentralSystemService:AuthorizeResponse";
const MISMATCH = {
  ok: false,
  error: { reason: "action-mismatch", faultCode: "Sender", path: "Action" },
};
const withAction = (text: string, from: string, to: string) => {
  const replaced = text.replace(`>${from}</`, `>${to}</`);
  if (replaced === text) throw new Error(`no action ${from}`);
  return replaced;
};

describe("OCPP 1.2 responses other implementations wrote", () => {
  for (const [file, action] of Object.entries(responses)) {
    it(`reads ${file}, and writes its body under the canonical action`, () => {
      const text = golden(file);
      const read = decodeSoap(dialect12, text, { role: "station" });
      expect(read).toMatchObject({
        ok: true,
        value: { kind: "response", action: "Authorize", addressing: { action } },
      });
      if (!read.ok || read.value.kind !== "response") return;
      if (!file.includes(".steve.")) {
        expect(read.value.payload).toEqual({
          idTagInfo: { status: "Accepted", expiryDate: "2026-12-20T12:00:00Z", parentIdTag: "x" },
        });
      }
      const written = encodeSoapResponse(dialect12, {
        requester: "station",
        action: "Authorize",
        payload: read.value.payload as never,
        addressing: { relatesTo: "urn:uuid:1" },
      });
      if (!written.ok) throw new Error(JSON.stringify(written.error));
      expect(bodyOf(written.value)).toBe(bodyOf(text));
      expect(decodeSoap(dialect12, written.value, { role: "station" })).toMatchObject({
        ok: true,
        value: { addressing: { action: CANONICAL } },
      });
    });
  }

  it("refuses either form of another operation's action, and an action of no form", () => {
    const text = golden("v12-authorize-response.steve.xml");
    const steve = responses["v12-authorize-response.steve.xml"];
    for (const other of [
      "urn://Ocpp/Cs/2010/08/CentralSystemService/StartTransactionResponse",
      "urn://Ocpp/Cs/2010/08/:CentralSystemService:StartTransactionResponse",
      // The station's service, the same operation name.
      "urn://Ocpp/Cp/2010/08/ChargePointService/AuthorizeResponse",
      "urn://Ocpp/Cs/2010/08/CentralSystemService:AuthorizeResponse",
      "/AuthorizeResponse",
    ]) {
      expect(decodeSoap(dialect12, withAction(text, steve, other), { role: "station" })).toEqual(
        MISMATCH,
      );
    }
  });

  it("gives the alternate action to responses only, never to a request or a Fault", () => {
    const request = golden("v12-remote-start-transaction-request.cxf.xml");
    for (const derived of [
      "urn://Ocpp/Cp/2010/08/ChargePointService/RemoteStartTransaction",
      "urn://Ocpp/Cp/2010/08/ChargePointService/RemoteStartTransactionRequest",
    ]) {
      expect(
        decodeSoap(dialect12, withAction(request, "/RemoteStartTransaction", derived), {
          role: "station",
        }),
      ).toEqual(MISMATCH);
    }
    const fault = golden("v12-authorize-response.steve.xml").replace(
      /<soap:Body>.*<\/soap:Body>/s,
      "<soap:Body><soap:Fault><soap:Code><soap:Value>soap:Receiver</soap:Value></soap:Code>" +
        '<soap:Reason><soap:Text xml:lang="en">x</soap:Text></soap:Reason></soap:Fault></soap:Body>',
    );
    expect(decodeSoap(dialect12, fault, { role: "station" })).toEqual(MISMATCH);
  });
});
