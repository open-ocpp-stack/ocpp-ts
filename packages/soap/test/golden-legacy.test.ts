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

// Which captured 1.2 responses the dialect's default action accepts: the
// other ones are refused, never read under another action.
const responses = {
  "v12-authorize-response.steve.xml": false,
  "v12-authorize-response.cxf-sei.xml": false,
  "v12-authorize-response.cxf-wsdl.xml": true,
  "v12-authorize-response.metro.xml": true,
} as const;

describe("OCPP 1.2 responses other implementations wrote", () => {
  const payload = {
    idTagInfo: { status: "Accepted", expiryDate: "2026-12-20T12:00:00Z", parentIdTag: "x" },
  };
  for (const [file, accepted] of Object.entries(responses)) {
    it(`${accepted ? "reads" : "refuses"} ${file}`, () => {
      const text = golden(file);
      const read = decodeSoap(dialect12, text, { role: "station" });
      if (!accepted) {
        expect(read).toEqual({
          ok: false,
          error: { reason: "action-mismatch", faultCode: "Sender", path: "Action" },
        });
        return;
      }
      expect(read).toMatchObject({ ok: true, value: { kind: "response", action: "Authorize" } });
      if (!read.ok || read.value.kind !== "response") return;
      if (!file.includes(".steve.")) expect(read.value.payload).toEqual(payload);
      const written = encodeSoapResponse(dialect12, {
        requester: "station",
        action: "Authorize",
        payload: read.value.payload as never,
        addressing: { relatesTo: "urn:uuid:1" },
      });
      if (!written.ok) throw new Error(JSON.stringify(written.error));
      expect(bodyOf(written.value)).toBe(bodyOf(text));
    });
  }
});
