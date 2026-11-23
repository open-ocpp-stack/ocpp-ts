import { describe, expect, it } from "vite-plus/test";
import { decodeFrame, rpcErrorCodes } from "../src/index.js";
import type { Version } from "../src/index.js";
import { legacy, versions } from "./wire-versions.js";

// Frame shapes: J16 §4.2.1-4.2.3, P4-201 §4.2.1-4.2.3, P4-21 §4.2.1-4.2.4.
const common = [
  ["CALL (2)", '[2,"19223201","BootNotification",{"chargePointVendor":"V"}]'],
  ["CALL (2) with null payload", '[2,"19223201","Heartbeat",null]'],
  ["CALLRESULT (3)", '[3,"19223201",{"status":"Accepted"}]'],
  ["CALLRESULT (3) with null payload", '[3,"19223201",null]'],
  ["CALLERROR (4)", '[4,"162376037","NotSupported","SendLocalList.req not implemented",{}]'],
] as const;

const latestOnly = [
  ["CALLRESULTERROR (5)", '[5,"19223201","ProtocolError","Bad tariff",{"field":"x"}]'],
  ["SEND (6)", '[6,"19223201","NotifyPeriodicEventStream",{"id":1}]'],
  ["SEND (6) with null payload", '[6,"19223201","NotifyPeriodicEventStream",null]'],
] as const;

const accepted = [
  ...versions.flatMap((version) =>
    common.map(([label, raw]) => [version, label, raw] as [Version, string, string]),
  ),
  ...latestOnly.map(([label, raw]) => ["2.1", label, raw] as [Version, string, string]),
];

describe("decodeFrame accepts every permitted frame kind", () => {
  it.each(accepted)("%s %s", (version, _label, raw) => {
    const result = decodeFrame(raw, { version });
    expect(result).toEqual({ ok: true, raw, frame: JSON.parse(raw) });
    expect(result.raw).toBe(raw);
  });

  it.each(versions)("keeps a null payload as null on %s (J16 Table 4, P4 §4.1.5)", (version) => {
    const result = decodeFrame('[2,"1","Heartbeat",null]', { version });
    expect(result.ok && result.frame[3]).toBeNull();
  });

  it.each(versions)("keeps vendor fields, key order and numbers on %s", (version) => {
    const raw =
      '[2,"a1","DataTransfer",{"zeta":1,"vendorId":"X","alpha":{"n":12345678901234,"f":1.5e3,"neg":-0.25}}]';
    const result = decodeFrame(raw, { version });
    if (!result.ok) throw new Error(result.diagnostic.message);
    expect(result.raw).toBe(raw);
    const payload = result.frame[3] as Record<string, unknown>;
    expect(Object.keys(payload)).toEqual(["zeta", "vendorId", "alpha"]);
    expect(payload["alpha"]).toEqual({ n: 12345678901234, f: 1500, neg: -0.25 });
    expect(JSON.stringify(result.frame)).toBe(JSON.stringify(JSON.parse(raw)));
  });

  it("accepts any string error code on decode (2.x peers send the 1.6 spelling)", () => {
    const raw = '[4,"1","OccurenceConstraintViolation","",{}]';
    expect(decodeFrame(raw, { version: "2.0.1" })).toEqual({
      ok: true,
      raw,
      frame: JSON.parse(raw),
    });
  });

  it.each(legacy)(
    "accepts a description longer than 255 characters on %s (no limit in J16 Table 6)",
    (version) => {
      const raw = JSON.stringify([4, "1", "GenericError", "x".repeat(300), {}]);
      expect(decodeFrame(raw, { version }).ok).toBe(true);
    },
  );

  it.each(versions)(
    "accepts a message id of exactly 36 characters on %s (J16 §4.1.4, P4 §4.1.4)",
    (version) => {
      const raw = JSON.stringify([3, "x".repeat(36), {}]);
      expect(decodeFrame(raw, { version }).ok).toBe(true);
    },
  );
});

// Signed CALL (P4-201/P4-21 §7.1): decoded as a frame, the JWS is not inspected (#54).
const signed = [
  '[2,"19223201",{},"BootNotification-Signed",{"payload":"eyJ9","signatures":[]}]',
  '[2,"19223201",{"vendorId":"X"},"Heartbeat-Signed",{}]',
] as const;

describe("decodeFrame accepts signed CALL frames on OCPP 2.x", () => {
  it.each(
    (["2.0.1", "2.1"] as const).flatMap((version) => signed.map((raw) => [version, raw] as const)),
  )("%s %s", (version, raw) => {
    const result = decodeFrame(raw, { version });
    expect(result).toStrictEqual({ ok: true, raw, frame: JSON.parse(raw) });
    expect(result.raw).toBe(raw);
  });
});

describe("decodeFrame programmer errors", () => {
  it("throws a TypeError for an unknown version", () => {
    const decode = () => decodeFrame('[3,"1",{}]', { version: "3.0" as Version });
    expect(decode).toThrow(TypeError);
    expect(decode).toThrow('Unknown OCPP version "3.0"');
  });
});

describe("rpcErrorCodes", () => {
  it("lists the 1.6 codes with the spellings kept by J16E §5.1/§5.2", () => {
    expect(rpcErrorCodes["1.6"]).toEqual([
      "NotImplemented",
      "NotSupported",
      "InternalError",
      "ProtocolError",
      "SecurityError",
      "FormationViolation",
      "PropertyConstraintViolation",
      "OccurenceConstraintViolation",
      "TypeConstraintViolation",
      "GenericError",
    ]);
  });

  it.each(["2.0.1", "2.1"] as const)("lists the 12 codes of %s (P4 §4.3)", (version) => {
    expect(rpcErrorCodes[version]).toEqual([
      "FormatViolation",
      "GenericError",
      "InternalError",
      "MessageTypeNotSupported",
      "NotImplemented",
      "NotSupported",
      "OccurrenceConstraintViolation",
      "PropertyConstraintViolation",
      "ProtocolError",
      "RpcFrameworkError",
      "SecurityError",
      "TypeConstraintViolation",
    ]);
  });

  it("is frozen", () => {
    expect(Object.isFrozen(rpcErrorCodes)).toBe(true);
    for (const version of versions) expect(Object.isFrozen(rpcErrorCodes[version])).toBe(true);
  });
});
