// Version × category matrix: one valid request and response per version, the
// 2.1 SEND, and one negative fixture per diagnostic category. The matrix is
// enumerated from the code tables, so a version or category without a
// fixture fails.
import { describe, expect, it } from "vite-plus/test";

import type { Result, Version } from "../src/model/index.js";
import { categoryCodes } from "../src/validation/codes.js";
import { createValidator } from "../src/validation/index.js";
import type { DiagnosticCategory, ValidationFailure } from "../src/validation/index.js";
import { schemas as v12 } from "../src/validation/v12.js";
import { schemas as v15 } from "../src/validation/v15.js";
import { schemas as v16 } from "../src/validation/v16.js";
import { schemas as v201 } from "../src/validation/v201.js";
import { schemas as v21 } from "../src/validation/v21.js";

interface Fixture {
  readonly action: string;
  readonly kind: "request" | "response" | "send";
  readonly payload: unknown;
  /** Pointer of the expected diagnostic. */
  readonly pointer: string;
  readonly limits?: { readonly maxDepth: number };
}

type Run = (fixture: Omit<Fixture, "pointer">) => Result<void, ValidationFailure<Version>>;
const limitsOf = ({ limits }: Omit<Fixture, "pointer">) => (limits === undefined ? {} : { limits });
// The fixture kinds are checked at runtime: a kind the version lacks throws.
const validators: Readonly<Record<Version, Run>> = {
  "1.2": (fixture) =>
    createValidator({ version: "1.2", schemas: v12, ...limitsOf(fixture) }).validate(
      fixture.action,
      fixture.kind as "request",
      fixture.payload,
    ),
  "1.5": (fixture) =>
    createValidator({ version: "1.5", schemas: v15, ...limitsOf(fixture) }).validate(
      fixture.action,
      fixture.kind as "request",
      fixture.payload,
    ),
  "1.6": (fixture) =>
    createValidator({ version: "1.6", schemas: v16, ...limitsOf(fixture) }).validate(
      fixture.action,
      fixture.kind as "request",
      fixture.payload,
    ),
  "2.0.1": (fixture) =>
    createValidator({ version: "2.0.1", schemas: v201, ...limitsOf(fixture) }).validate(
      fixture.action,
      fixture.kind as "request",
      fixture.payload,
    ),
  "2.1": (fixture) =>
    createValidator({ version: "2.1", schemas: v21, ...limitsOf(fixture) }).validate(
      fixture.action,
      fixture.kind,
      fixture.payload,
    ),
};

const token2x = { idToken: { idToken: "04A2B3C4", type: "Central" } };
const valid: Record<Version, readonly Omit<Fixture, "pointer">[]> = {
  "1.2": [
    { action: "Authorize", kind: "request", payload: { idTag: "04A2B3C4" } },
    { action: "BootNotification", kind: "response", payload: { status: "Rejected" } },
  ],
  "1.5": [
    { action: "Authorize", kind: "request", payload: { idTag: "04A2B3C4" } },
    {
      action: "BootNotification",
      kind: "response",
      payload: { status: "Accepted", currentTime: "2026-11-22T10:00:00Z", heartbeatInterval: 300 },
    },
  ],
  "1.6": [
    { action: "Authorize", kind: "request", payload: { idTag: "04A2B3C4" } },
    { action: "Authorize", kind: "response", payload: { idTagInfo: { status: "Accepted" } } },
  ],
  "2.0.1": [
    { action: "Authorize", kind: "request", payload: token2x },
    { action: "Authorize", kind: "response", payload: { idTokenInfo: { status: "Accepted" } } },
  ],
  "2.1": [
    { action: "Authorize", kind: "request", payload: token2x },
    { action: "Authorize", kind: "response", payload: { idTokenInfo: { status: "Accepted" } } },
    {
      action: "NotifyPeriodicEventStream",
      kind: "send",
      payload: { id: 1, pending: 0, basetime: "2026-11-22T10:00:00Z", data: [{ t: 0, v: "12.5" }] },
    },
  ],
};

const negative16: Record<DiagnosticCategory, Fixture> = {
  structure: {
    action: "Authorize",
    kind: "request",
    payload: { idTag: "04A2B3C4", extra: 1 },
    pointer: "",
  },
  occurrence: { action: "Authorize", kind: "request", payload: {}, pointer: "" },
  type: { action: "Authorize", kind: "request", payload: { idTag: 42 }, pointer: "/idTag" },
  value: {
    action: "Authorize",
    kind: "response",
    payload: { idTagInfo: { status: "Maybe" } },
    pointer: "/idTagInfo/status",
  },
  limit: {
    action: "Authorize",
    kind: "response",
    payload: { idTagInfo: { status: {} } },
    pointer: "/idTagInfo/status",
    limits: { maxDepth: 1 },
  },
  "unknown-action": { action: "NoSuchAction", kind: "request", payload: {}, pointer: "" },
};
// Differences between the derived schemas and the 1.6 ones: 1.2 has no length
// limit and no DataTransfer, and both name the 1.6 `interval` heartbeatInterval.
const negative12: Record<DiagnosticCategory, Fixture> = {
  ...negative16,
  type: {
    action: "BootNotification",
    kind: "response",
    payload: { status: "Accepted", heartbeatInterval: "300" },
    pointer: "/heartbeatInterval",
  },
  "unknown-action": { action: "DataTransfer", kind: "request", payload: {}, pointer: "" },
};
const negative15: Record<DiagnosticCategory, Fixture> = {
  ...negative16,
  occurrence: {
    action: "BootNotification",
    kind: "response",
    payload: { status: "Accepted", currentTime: "2026-11-22T10:00:00Z", interval: 300 },
    pointer: "",
  },
  value: {
    action: "Authorize",
    kind: "request",
    payload: { idTag: "0".repeat(21) },
    pointer: "/idTag",
  },
  "unknown-action": { action: "TriggerMessage", kind: "request", payload: {}, pointer: "" },
};
const negative2x: Record<DiagnosticCategory, Fixture> = {
  structure: {
    action: "Authorize",
    kind: "request",
    payload: { ...token2x, extra: 1 },
    pointer: "",
  },
  occurrence: { action: "Authorize", kind: "request", payload: {}, pointer: "" },
  type: {
    action: "Authorize",
    kind: "request",
    payload: { idToken: { idToken: 42, type: "Central" } },
    pointer: "/idToken/idToken",
  },
  value: {
    action: "Authorize",
    kind: "response",
    payload: { idTokenInfo: { status: "Maybe" } },
    pointer: "/idTokenInfo/status",
  },
  limit: {
    action: "Authorize",
    kind: "response",
    payload: { idTokenInfo: { status: {} } },
    pointer: "/idTokenInfo/status",
    limits: { maxDepth: 1 },
  },
  "unknown-action": { action: "NoSuchAction", kind: "response", payload: {}, pointer: "" },
};
const negative: Record<Version, Record<DiagnosticCategory, Fixture>> = {
  "1.2": negative12,
  "1.5": negative15,
  "1.6": negative16,
  "2.0.1": negative2x,
  "2.1": negative2x,
};

const versions = Object.keys(categoryCodes) as Version[];

describe("validation matrix", () => {
  it("covers every version of the code tables", () => {
    expect(versions.sort()).toEqual(Object.keys(validators).sort());
  });

  for (const version of versions) {
    describe(version, () => {
      for (const fixture of valid[version]) {
        it("accepts a valid " + fixture.action + " " + fixture.kind, () => {
          expect(validators[version](fixture)).toEqual({ ok: true, value: undefined });
        });
      }

      const codes = categoryCodes[version];
      for (const category of Object.keys(codes) as DiagnosticCategory[]) {
        it("reports " + category + " as " + codes[category], () => {
          const fixture = negative[version][category];
          expect(fixture, category).toBeDefined();
          const result = validators[version](fixture);
          expect(result.ok).toBe(false);
          if (result.ok) return;
          expect(result.error.code).toBe(codes[category]);
          expect(result.error.diagnostics[0]).toMatchObject({
            instancePath: fixture.pointer,
            category,
            code: codes[category],
          });
        });
      }
    });
  }
});

// The 11 OCPP 1.6 Security Whitepaper Edition 4 actions belong to the 1.6
// JSON catalog: one valid request and response each, and one invalid
// request per action naming the diagnostic its schema constraint raises. The
// four certificate and firmware responses add invalid payloads of one fault.
interface ExpectedDiagnostic {
  readonly instancePath: string;
  readonly keyword: string;
}
interface WhitepaperFixture {
  readonly request: unknown;
  readonly response: unknown;
  readonly invalid: unknown;
  readonly diagnostic: ExpectedDiagnostic;
  readonly invalidResponses?: readonly {
    readonly payload: unknown;
    readonly diagnostic: ExpectedDiagnostic;
  }[];
}
// The status fault uses a value that the response of another action allows.
const invalidStatuses = (status: string) => [
  { payload: { status }, diagnostic: { instancePath: "/status", keyword: "enum" } },
  { payload: {}, diagnostic: { instancePath: "", keyword: "required" } },
];
const hashData = {
  hashAlgorithm: "SHA256",
  issuerNameHash: "a1b2",
  issuerKeyHash: "c3d4",
  serialNumber: "0123",
};
const whitepaper: Record<string, WhitepaperFixture> = {
  CertificateSigned: {
    request: { certificateChain: "-----BEGIN CERTIFICATE-----" },
    response: { status: "Accepted" },
    invalid: { certificateChain: "x".repeat(10_001) },
    diagnostic: { instancePath: "/certificateChain", keyword: "maxLength" },
    invalidResponses: invalidStatuses("Failed"),
  },
  DeleteCertificate: {
    request: { certificateHashData: hashData },
    response: { status: "NotFound" },
    invalid: { certificateHashData: { ...hashData, hashAlgorithm: "MD5" } },
    diagnostic: { instancePath: "/certificateHashData/hashAlgorithm", keyword: "enum" },
  },
  ExtendedTriggerMessage: {
    request: { requestedMessage: "SignChargePointCertificate", connectorId: 1 },
    response: { status: "Accepted" },
    invalid: { requestedMessage: "DiagnosticsStatusNotification" },
    diagnostic: { instancePath: "/requestedMessage", keyword: "enum" },
  },
  GetInstalledCertificateIds: {
    request: { certificateType: "CentralSystemRootCertificate" },
    response: { status: "Accepted", certificateHashData: [hashData] },
    invalid: {},
    diagnostic: { instancePath: "", keyword: "required" },
    invalidResponses: [
      ...invalidStatuses("Rejected"),
      {
        payload: {
          status: "Accepted",
          certificateHashData: [
            { hashAlgorithm: "SHA256", issuerNameHash: "a1b2", issuerKeyHash: "c3d4" },
          ],
        },
        diagnostic: { instancePath: "/certificateHashData/0", keyword: "required" },
      },
      {
        payload: {
          status: "Accepted",
          certificateHashData: [{ ...hashData, hashAlgorithm: "SHA1" }],
        },
        diagnostic: { instancePath: "/certificateHashData/0/hashAlgorithm", keyword: "enum" },
      },
      {
        payload: {
          status: "Accepted",
          certificateHashData: [{ ...hashData, certificateType: "CentralSystemRootCertificate" }],
        },
        diagnostic: { instancePath: "/certificateHashData/0", keyword: "additionalProperties" },
      },
      {
        payload: {
          status: "Accepted",
          certificateHashData: [{ ...hashData, serialNumber: "0".repeat(41) }],
        },
        diagnostic: { instancePath: "/certificateHashData/0/serialNumber", keyword: "maxLength" },
      },
      {
        payload: { status: "Accepted", certificateHashData: [] },
        diagnostic: { instancePath: "/certificateHashData", keyword: "minItems" },
      },
    ],
  },
  GetLog: {
    request: {
      logType: "SecurityLog",
      requestId: 7,
      log: { remoteLocation: "ftp://logs.example.com/upload" },
    },
    response: { status: "Accepted", filename: "security.log" },
    invalid: { logType: "SecurityLog", requestId: 7, log: {} },
    diagnostic: { instancePath: "/log", keyword: "required" },
  },
  InstallCertificate: {
    request: {
      certificateType: "ManufacturerRootCertificate",
      certificate: "-----BEGIN CERTIFICATE-----",
    },
    response: { status: "Rejected" },
    invalid: { certificateType: "ManufacturerRootCertificate", certificate: "x".repeat(5501) },
    diagnostic: { instancePath: "/certificate", keyword: "maxLength" },
    invalidResponses: invalidStatuses("NotFound"),
  },
  LogStatusNotification: {
    request: { status: "Uploaded", requestId: 7 },
    response: {},
    invalid: { status: "Done" },
    diagnostic: { instancePath: "/status", keyword: "enum" },
  },
  SecurityEventNotification: {
    request: { type: "FirmwareUpdated", timestamp: "2026-11-22T10:00:00Z" },
    response: {},
    invalid: { type: "FirmwareUpdated" },
    diagnostic: { instancePath: "", keyword: "required" },
  },
  SignCertificate: {
    request: { csr: "-----BEGIN CERTIFICATE REQUEST-----" },
    response: { status: "Accepted" },
    invalid: { csr: 42 },
    diagnostic: { instancePath: "/csr", keyword: "type" },
  },
  SignedFirmwareStatusNotification: {
    request: { status: "SignatureVerified", requestId: 3 },
    response: {},
    invalid: { status: "Verified" },
    diagnostic: { instancePath: "/status", keyword: "enum" },
  },
  SignedUpdateFirmware: {
    request: {
      requestId: 3,
      firmware: {
        location: "https://firmware.example.com/v2.bin",
        retrieveDateTime: "2026-11-22T10:00:00Z",
        signingCertificate: "-----BEGIN CERTIFICATE-----",
        signature: "c2lnbmF0dXJl",
      },
    },
    response: { status: "InvalidCertificate" },
    invalid: { requestId: 3, firmware: { location: "https://firmware.example.com/v2.bin" } },
    diagnostic: { instancePath: "/firmware", keyword: "required" },
    invalidResponses: invalidStatuses("Failed"),
  },
};

describe("OCPP 1.6 Security Whitepaper actions", () => {
  const validator = createValidator({ version: "1.6", schemas: v16 });

  it("covers the 11 whitepaper actions", () => {
    expect(Object.keys(whitepaper)).toHaveLength(11);
  });

  it("covers the invalid responses of the certificate and firmware actions", () => {
    const counts = Object.entries(whitepaper).flatMap(([action, { invalidResponses }]) =>
      invalidResponses === undefined ? [] : [[action, invalidResponses.length]],
    );
    expect(Object.fromEntries(counts)).toEqual({
      CertificateSigned: 2,
      GetInstalledCertificateIds: 7,
      InstallCertificate: 2,
      SignedUpdateFirmware: 2,
    });
  });

  for (const [action, fixture] of Object.entries(whitepaper)) {
    it("accepts a valid " + action + " request and response", () => {
      expect(validator.validate(action, "request", fixture.request)).toEqual({
        ok: true,
        value: undefined,
      });
      expect(validator.validate(action, "response", fixture.response)).toEqual({
        ok: true,
        value: undefined,
      });
    });

    it("rejects an invalid " + action + " request on " + fixture.diagnostic.keyword, () => {
      const result = validator.validate(action, "request", fixture.invalid);
      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.error.diagnostics[0]).toMatchObject(fixture.diagnostic);
    });

    for (const { payload, diagnostic } of fixture.invalidResponses ?? []) {
      const fault = diagnostic.keyword + " at " + (diagnostic.instancePath || "the root");
      it("rejects an invalid " + action + " response on " + fault, () => {
        const result = validator.validate(action, "response", payload);
        expect(result.ok).toBe(false);
        if (result.ok) return;
        expect(result.error.diagnostics[0]).toMatchObject(diagnostic);
      });
    }
  }
});

describe("validator isolation", () => {
  it("never validates another version's actions", () => {
    // NotifyAllowedEnergyTransfer is new in 2.1: no implicit conversion.
    const result = validators["2.0.1"]({
      action: "NotifyAllowedEnergyTransfer",
      kind: "request",
      payload: {},
    });
    expect(result.ok || result.error.diagnostics).toEqual([
      { instancePath: "", keyword: "action", category: "unknown-action", code: "NotImplemented" },
    ]);
  });

  it("shares no compiled schema between validators", () => {
    // The same schema objects, compiled first with maxDepth 1: a cache shared
    // between validators would hand the second one the first one's limit.
    const fixture = {
      action: "Authorize",
      kind: "response",
      payload: { idTokenInfo: { status: "Accepted", groupIdToken: token2x.idToken } },
    } as const;
    const limited = validators["2.0.1"]({ ...fixture, limits: { maxDepth: 1 } });
    expect(limited.ok || limited.error.code).toBe("GenericError");
    expect(validators["2.0.1"](fixture)).toEqual({ ok: true, value: undefined });
  });
});
