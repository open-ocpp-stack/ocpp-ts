// The summary of the certificate a station presents (#26): what the server
// adapter reads from the TLS socket of a request, and nothing else.
import { describe, expect, it } from "vite-plus/test";

import { peerCertificateOf } from "../src/transports/websocket/adapters/peer-certificate.js";

const certificate = {
  subject: { C: "FR", O: "Example CPO", CN: "SN-0001" },
  issuer: { O: "Example CPO", CN: "Example CA" },
  subjectaltname: 'DNS:cp.example, IP Address:192.0.2.1, DNS:"a, b"',
  serialNumber: "0A1B",
  fingerprint: "11:22",
  fingerprint256: "AA:BB:CC",
  valid_from: "Nov 27 10:00:00 2026 GMT",
  valid_to: "Nov 29 10:00:00 2026 GMT",
  raw: new Uint8Array([1, 2, 3]),
  pubkey: new Uint8Array([4, 5, 6]),
  modulus: "C0FFEE",
  exponent: "0x10001",
};
const socket = (peer: unknown, authorized: unknown) => ({
  getPeerCertificate: () => peer,
  authorized,
  authorizationError: "UNABLE_TO_VERIFY_LEAF_SIGNATURE",
});

describe("the summary of a peer certificate", () => {
  it("keeps the metadata of a verified certificate, frozen", () => {
    const summary = peerCertificateOf(socket(certificate, true));
    expect(summary).toStrictEqual({
      subjectCN: "SN-0001",
      subjectO: "Example CPO",
      subjectAltNames: ["DNS:cp.example", "IP Address:192.0.2.1", 'DNS:"a, b"'],
      issuerCN: "Example CA",
      serialNumber: "0A1B",
      fingerprint256: "AA:BB:CC",
      validFrom: "2026-11-27T10:00:00.000Z",
      validTo: "2026-11-29T10:00:00.000Z",
      verified: true,
    });
    expect(Object.isFrozen(summary)).toBe(true);
    expect(Object.isFrozen(summary?.subjectAltNames)).toBe(true);
  });

  it.each<readonly [string, unknown]>([
    ["false", false],
    ["absent", undefined],
    ["truthy but not true", 1],
  ])("is not verified when authorized is %s", (_case, authorized) => {
    expect(peerCertificateOf(socket(certificate, authorized))?.verified).toBe(false);
  });

  it.each<readonly [string, unknown]>([
    ["an empty object, Node's answer without a certificate", {}],
    ["null", null],
    ["a certificate without fingerprint", { ...certificate, fingerprint256: undefined }],
    ["an empty fingerprint", { ...certificate, fingerprint256: "" }],
  ])("is absent for %s", (_case, peer) => {
    expect(peerCertificateOf(socket(peer, true))).toBeUndefined();
  });

  it("is absent for a socket that cannot tell", () => {
    expect(peerCertificateOf({})).toBeUndefined();
    expect(
      peerCertificateOf({
        getPeerCertificate: () => {
          throw new Error("closed");
        },
      }),
    ).toBeUndefined();
  });

  it("leaves out a name the subject holds several times, or not as text", () => {
    const summary = peerCertificateOf(
      socket(
        {
          ...certificate,
          subject: { CN: ["SN-0001", "SN-0002"], O: 42 },
          issuer: undefined,
          subjectaltname: undefined,
          valid_from: "not a date",
        },
        true,
      ),
    );
    expect(summary).toStrictEqual({
      subjectAltNames: [],
      serialNumber: "0A1B",
      fingerprint256: "AA:BB:CC",
      validTo: "2026-11-29T10:00:00.000Z",
      verified: true,
    });
  });

  it("carries no raw bytes, key or verification error", () => {
    const text = JSON.stringify(peerCertificateOf(socket(certificate, false)));
    expect(text).not.toMatch(/raw|pubkey|modulus|exponent|C0FFEE|UNABLE|11:22/);
  });
});
