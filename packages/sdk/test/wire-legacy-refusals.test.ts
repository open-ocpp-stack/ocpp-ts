// CALLERROR texts, and the wire texts OCPP 1.2 and 1.5 refuse (ADR 0008). Rows
// that wire-refusals and wire-encode already run on both versions are not
// repeated: the decoding of types 5 and 6, and of a CALL id of 37 characters.
import { describe, expect, it } from "vite-plus/test";
import { decodeFrame, encodeFrame, isRpcErrorCode, rpcErrorCodes } from "../src/index.js";
import { authorizeAction, createValidator } from "../src/validation/index.js";
import type { AuthorizationInput } from "../src/validation/index.js";
import { schemas as v12 } from "../src/validation/v12.js";
import { schemas as v15 } from "../src/validation/v15.js";
import type { LegacyVersion } from "./legacy-payloads.js";

const versions = ["1.2", "1.5"] as const;
const levels = ["ignore", "warn", "block"] as const;

const onBoth = <Row extends readonly unknown[]>(rows: readonly Row[]) =>
  versions.flatMap((version) => rows.map((row) => [version, ...row] as const));

/** Encodes a frame whose type another version or a refusal rules out. */
const encode = (version: LegacyVersion, frame: readonly unknown[]) =>
  encodeFrame(frame as never, { version });
const encodeRefusal = (version: LegacyVersion, frame: readonly unknown[]) => {
  const result = encode(version, frame);
  return result.ok ? result.raw : result.reason;
};
/** The frame of `raw`, which must decode to what it spells. */
const decoded = (version: LegacyVersion, raw: string) => {
  const result = decodeFrame(raw, { version });
  expect(result).toStrictEqual({ ok: true, raw, frame: JSON.parse(raw) as unknown });
  if (!result.ok) throw new Error("expected a frame");
  return result.frame;
};

// J16 §4.2.3 Table 7, with the spellings J16E §5.1/§5.2 keep on the wire.
const callErrors = [
  [
    "NotImplemented",
    '[4,"e-01","NotImplemented","No such action",{}]',
    [4, "e-01", "NotImplemented", "No such action", {}],
  ],
  [
    "NotSupported",
    '[4,"e-02","NotSupported","Not on this station",{"action":"GetDiagnostics"}]',
    [4, "e-02", "NotSupported", "Not on this station", { action: "GetDiagnostics" }],
  ],
  ["InternalError", '[4,"e-03","InternalError","",{}]', [4, "e-03", "InternalError", "", {}]],
  [
    "ProtocolError",
    '[4,"e-04","ProtocolError","Boot first",{"retry":true}]',
    [4, "e-04", "ProtocolError", "Boot first", { retry: true }],
  ],
  [
    "SecurityError",
    '[4,"e-05","SecurityError","Refused",{}]',
    [4, "e-05", "SecurityError", "Refused", {}],
  ],
  [
    "FormationViolation",
    '[4,"e-06","FormationViolation","Unknown property",{"at":["values",0]}]',
    [4, "e-06", "FormationViolation", "Unknown property", { at: ["values", 0] }],
  ],
  [
    "PropertyConstraintViolation",
    '[4,"e-07","PropertyConstraintViolation","idTag too long",{"max":20}]',
    [4, "e-07", "PropertyConstraintViolation", "idTag too long", { max: 20 }],
  ],
  [
    "OccurenceConstraintViolation",
    '[4,"e-08","OccurenceConstraintViolation","idTag missing",{}]',
    [4, "e-08", "OccurenceConstraintViolation", "idTag missing", {}],
  ],
  [
    "TypeConstraintViolation",
    '[4,"e-09","TypeConstraintViolation","meterStart: \\"12\\"",{}]',
    [4, "e-09", "TypeConstraintViolation", 'meterStart: "12"', {}],
  ],
  [
    "GenericError",
    '[4,"e-10","GenericError","Réessayer",{"vendor":{"code":null}}]',
    [4, "e-10", "GenericError", "Réessayer", { vendor: { code: null } }],
  ],
] as const;

describe("OCPP 1.2 and 1.5 CALLERROR", () => {
  it.each(versions)("%s has exactly the ten 1.6 codes", (version) => {
    expect(callErrors).toHaveLength(10);
    expect([...rpcErrorCodes[version]].sort()).toEqual(callErrors.map(([code]) => code).sort());
  });

  it.each(onBoth(callErrors))("%s %s has a golden text", (version, code, wire, frame) => {
    expect(isRpcErrorCode(version, code)).toBe(true);
    expect(encode(version, frame)).toStrictEqual({ ok: true, raw: wire });
    expect(decodeFrame(wire, { version })).toStrictEqual({ ok: true, raw: wire, frame });
  });

  // The code table is enforced on encode only (« Error codes » in
  // docs/ocpp-j-codec.md): the decoder accepts any string code.
  it.each(
    onBoth([
      ["OccurrenceConstraintViolation", '[4,"e-11","OccurrenceConstraintViolation","",{}]'],
      ["FormatViolation", '[4,"e-12","FormatViolation","",{}]'],
      ["RpcFrameworkError", '[4,"e-13","RpcFrameworkError","",{}]'],
      ["MessageTypeNotSupported", '[4,"e-14","MessageTypeNotSupported","",{}]'],
    ] as const),
  )("%s decodes the 2.x code %s and never writes it", (version, code, wire) => {
    expect(isRpcErrorCode(version, code)).toBe(false);
    expect(decoded(version, wire)).toContain(code);
    expect(encodeRefusal(version, JSON.parse(wire) as unknown[])).toBe("invalid-error");
  });
});

describe("OCPP 1.2 and 1.5 refuse to write the 2.1 message types", () => {
  it.each(
    onBoth([
      ["CALLRESULTERROR", [5, "r-1", "InternalError", "Lost", { step: 2 }]],
      ["SEND", [6, "s-1", "Heartbeat", {}]],
    ] as const),
  )("%s %s", (version, _label, frame) => {
    expect(encodeRefusal(version, frame)).toBe("unsupported-message-type");
  });
});

describe("OCPP 1.2 and 1.5 message ids", () => {
  const id36 = "b7c1f0de-52a8-4e19-9d63-0fa84c2e71b5";
  const id37 = "b7c1f0de-52a8-4e19-9d63-0fa84c2e71b5x";
  const framesOf = (id: string) =>
    [
      ["CALL", [2, id, "Heartbeat", {}]],
      ["CALLRESULT", [3, id, { currentTime: "2026-03-14T08:30:30Z" }]],
      ["CALLERROR", [4, id, "GenericError", "", {}]],
    ] as const;

  it.each(onBoth(framesOf(id37)))("%s %s refuses 37 characters", (version, kind, frame) => {
    // A CALLERROR is written with it: the answer to such a CALL.
    if (kind === "CALLERROR") expect(encodeFrame(frame, { version }).ok).toBe(true);
    else expect(encodeRefusal(version, frame)).toBe("invalid-message-id");
    if (kind === "CALL") return;
    const result = decodeFrame(JSON.stringify(frame), { version });
    expect(result).toMatchObject({
      ok: false,
      diagnostic: { reason: "invalid-message-id", messageId: id37, response: { kind: "ignore" } },
    });
  });

  // ADR 0008 « Frames »: the codec does not restrict the characters of an id,
  // where the informative GIR specification keeps to letters and digits.
  it.each(
    onBoth(
      [id36, "a-b_c", "_", "-", "cp:7/{42}.req#1", "é n° 4", "0"].flatMap((id) =>
        framesOf(id).map(([kind, frame]) => [kind, id, frame] as const),
      ),
    ),
  )("%s %s accepts the id %s", (version, _kind, _id, frame) => {
    const raw = JSON.stringify(frame);
    expect(encode(version, frame)).toStrictEqual({ ok: true, raw });
    expect(decodeFrame(raw, { version })).toStrictEqual({ ok: true, raw, frame });
  });
});

describe("a 1.5 text with the other spelling of a property", () => {
  const spelled = (path: string) => [`additionalProperties ${path}`, `required ${path}`];
  it.each([
    [
      "MeterValues",
      "request",
      "values[].values[]",
      '[2,"m-1","MeterValues",{"connectorId":1,"values":[{"timestamp":"2026-05-02T18:15:00Z","values":[{"value":"3.6"}]}]}]',
      spelled("/values/0"),
    ],
    [
      "StopTransaction",
      "request",
      "transactionData[].values[].values[]",
      '[2,"t-1","StopTransaction",{"transactionId":9001,"timestamp":"2026-05-02T19:30:00Z","meterStop":14250,"transactionData":[{"values":[{"timestamp":"2026-05-02T19:30:00Z","values":[{"value":"14250"}]}]}]}]',
      spelled("/transactionData/0/values/0"),
    ],
    [
      "BootNotification",
      "response",
      "the 1.6 interval",
      '[3,"b-1",{"status":"Accepted","currentTime":"2026-05-02T17:40:00Z","interval":900}]',
      spelled(""),
    ],
  ] as const)("%s %s is refused: %s", (action, kind, _label, wire, diagnostics) => {
    const payload = decoded("1.5", wire).at(-1);
    for (const specificationDivergences of levels) {
      const validator = createValidator({ version: "1.5", schemas: v15, specificationDivergences });
      const result = validator.safeParse(action, kind as "request", payload);
      const found = result.ok
        ? []
        : result.error.diagnostics.map((issue) => `${issue.keyword} ${issue.instancePath}`);
      expect(found.sort(), specificationDivergences).toEqual(diagnostics);
    }
  });
});

describe("an action the version does not define", () => {
  const unknownActions = [
    [
      "1.2",
      "DataTransfer",
      "station",
      "csms",
      '[2,"u-12","DataTransfer",{"vendorId":"net.example.nl","data":"on"}]',
      '[4,"u-12","NotImplemented","DataTransfer",{}]',
    ],
    [
      "1.2",
      "GetConfiguration",
      "csms",
      "station",
      '[2,"u-13","GetConfiguration",{"key":["HeartBeatInterval"]}]',
      '[4,"u-13","NotImplemented","GetConfiguration",{}]',
    ],
    [
      "1.5",
      "TriggerMessage",
      "csms",
      "station",
      '[2,"u-15","TriggerMessage",{"requestedMessage":"Heartbeat"}]',
      '[4,"u-15","NotImplemented","TriggerMessage",{}]',
    ],
  ] as const;

  it.each(unknownActions)(
    "%s %s from %s decodes, and owes a NotImplemented CALLERROR",
    (version, action, sender, receiver, wire, owed) => {
      const [, messageId, received] = decoded(version, wire);
      const input = { version, action: received, frame: "call", sender, receiver };
      const result = authorizeAction(input as AuthorizationInput);
      if (result.ok) throw new Error("expected a refusal");
      expect(result.error).toStrictEqual({
        version,
        action,
        frame: "call",
        reason: "unknown-action",
        code: "NotImplemented",
      });
      const { code } = result.error;
      expect(encode(version, [4, messageId, code, action, {}])).toStrictEqual({
        ok: true,
        raw: owed,
      });
    },
  );
});

// ADR 0008: the derived 1.2 schema has the connectorId of §6.22, which the WSDL omits.
describe("the connectorId of a 1.2 RemoteStartTransaction text", () => {
  const wire = '[2,"rs-1","RemoteStartTransaction",{"idTag":"APP-00017","connectorId":2}]';
  const payload = { idTag: "APP-00017", connectorId: 2 };
  const divergence = {
    rule: "1.2-remote-start-transaction-connector-id",
    instancePath: "",
    keyword: "additionalProperties",
    category: "structure",
  };
  const source = { document: "OCPP 1.2/OCPP 1.2 specification.pdf.pdf", section: "6.22" };
  const code = "FormationViolation";

  it.each([
    ["ignore", { ok: true, value: payload }],
    ["warn", { ok: true, value: payload, warnings: [{ ...divergence, source }] }],
    [
      "block",
      {
        ok: false,
        error: {
          version: "1.2",
          action: "RemoteStartTransaction",
          kind: "request",
          code,
          diagnostics: [{ ...divergence, code }],
        },
      },
    ],
  ] as const)("at %s", (specificationDivergences, expected) => {
    const frame = decoded("1.2", wire);
    expect(encode("1.2", frame)).toStrictEqual({ ok: true, raw: wire });
    const validator = createValidator({ version: "1.2", schemas: v12, specificationDivergences });
    const result = validator.safeParse("RemoteStartTransaction", "request", frame.at(-1));
    expect(result).toStrictEqual(expected);
  });
});
