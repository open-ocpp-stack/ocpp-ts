// The specification divergence rules of OCPP 1.2 and 1.5, written out. Nothing
// here is read from normative/legacy-divergences.json: deleting or changing a
// rule there must turn these cases red.
import type { LegacyVersion } from "./legacy-payloads.js";

export interface DivergenceCase {
  readonly id: string;
  readonly version: LegacyVersion;
  readonly action: string;
  readonly kind: "request" | "response";
  readonly section: string;
  readonly instancePath: string;
  readonly keyword: "maxLength" | "additionalProperties";
  readonly category: "value" | "structure";
  readonly code: "PropertyConstraintViolation" | "FormationViolation";
  /** The value of `keyword` in the rule, for the rules on a length. */
  readonly limit?: number;
  /** A value the rule refuses, recognizable wherever it would leak. */
  readonly marker: string;
  /** Breaks this rule only; the derived schema accepts it. */
  readonly broken: object;
}

export interface LengthCase extends DivergenceCase {
  readonly limit: number;
  /** The payload with `value` in the place the rule bounds. */
  readonly payload: (value: string) => object;
}

const T0 = "2026-11-22T10:00:00Z";
let count = 0;

/** A rule that bounds a string: `broken` holds one character more than `limit`. */
function length(
  id: string,
  action: string,
  kind: "request" | "response",
  section: string,
  instancePath: string,
  limit: number,
  payload: (value: string) => object,
): LengthCase {
  count += 1;
  const marker = `MARKER${count}-`;
  return {
    id,
    version: id.startsWith("1.2-") ? "1.2" : "1.5",
    action,
    kind,
    section,
    instancePath,
    keyword: "maxLength",
    category: "value",
    code: "PropertyConstraintViolation",
    marker,
    limit,
    payload,
    broken: payload(marker.padEnd(limit + 1, "x")),
  };
}

const boot = (field: string) => (value: string) => ({
  chargePointVendor: "Vendor",
  chargePointModel: "Model",
  [field]: value,
});
const tagInfo = (value: string) => ({ idTagInfo: { status: "Accepted", parentIdTag: value } });
const idTagIn = (rest: object) => (value: string) => ({ ...rest, idTag: value });
const status = (field: string) => (value: string) => ({
  connectorId: 1,
  status: "Available",
  errorCode: "NoError",
  [field]: value,
});
const keyOf = (value: string) => ({ key: value, value: "1" });
const valueOf = (value: string) => ({ key: "Key", value });

// prettier-ignore
export const lengthCases: readonly LengthCase[] = [
  length("1.2-authorize-request-id-tag", "Authorize", "request", "6.2", "/idTag", 15, idTagIn({})),
  length("1.2-authorize-response-id-tag-info-parent-id-tag", "Authorize", "response", "7.10", "/idTagInfo/parentIdTag", 15, tagInfo),
  length("1.2-boot-notification-request-charge-box-serial-number", "BootNotification", "request", "6.4", "/chargeBoxSerialNumber", 25, boot("chargeBoxSerialNumber")),
  length("1.2-boot-notification-request-charge-point-model", "BootNotification", "request", "6.4", "/chargePointModel", 20, boot("chargePointModel")),
  length("1.2-boot-notification-request-charge-point-serial-number", "BootNotification", "request", "6.4", "/chargePointSerialNumber", 25, boot("chargePointSerialNumber")),
  length("1.2-boot-notification-request-charge-point-vendor", "BootNotification", "request", "6.4", "/chargePointVendor", 20, boot("chargePointVendor")),
  length("1.2-boot-notification-request-firmware-version", "BootNotification", "request", "6.4", "/firmwareVersion", 20, boot("firmwareVersion")),
  length("1.2-boot-notification-request-iccid", "BootNotification", "request", "6.4", "/iccid", 20, boot("iccid")),
  length("1.2-boot-notification-request-imsi", "BootNotification", "request", "6.4", "/imsi", 20, boot("imsi")),
  length("1.2-boot-notification-request-meter-serial-number", "BootNotification", "request", "6.4", "/meterSerialNumber", 25, boot("meterSerialNumber")),
  length("1.2-boot-notification-request-meter-type", "BootNotification", "request", "6.4", "/meterType", 25, boot("meterType")),
  length("1.2-change-configuration-request-key", "ChangeConfiguration", "request", "6.8", "/key", 50, keyOf),
  length("1.2-change-configuration-request-value", "ChangeConfiguration", "request", "6.8", "/value", 500, valueOf),
  length("1.2-get-diagnostics-response-file-name", "GetDiagnostics", "response", "6.15", "/fileName", 255, (fileName) => ({ fileName })),
  length("1.2-remote-start-transaction-request-id-tag", "RemoteStartTransaction", "request", "6.22", "/idTag", 15, idTagIn({})),
  length("1.2-start-transaction-request-id-tag", "StartTransaction", "request", "6.28", "/idTag", 15, idTagIn({ connectorId: 1, timestamp: T0, meterStart: 0 })),
  length("1.2-start-transaction-response-id-tag-info-parent-id-tag", "StartTransaction", "response", "7.10", "/idTagInfo/parentIdTag", 15, (value) => ({ transactionId: 1, ...tagInfo(value) })),
  length("1.2-stop-transaction-response-id-tag-info-parent-id-tag", "StopTransaction", "response", "7.10", "/idTagInfo/parentIdTag", 15, tagInfo),
  length("1.5-change-configuration-request-key", "ChangeConfiguration", "request", "6.9", "/key", 50, keyOf),
  length("1.5-change-configuration-request-value", "ChangeConfiguration", "request", "6.9", "/value", 500, valueOf),
  length("1.5-data-transfer-request-message-id", "DataTransfer", "request", "6.13", "/messageId", 50, (messageId) => ({ vendorId: "acme", messageId })),
  length("1.5-data-transfer-request-vendor-id", "DataTransfer", "request", "6.13", "/vendorId", 255, (vendorId) => ({ vendorId })),
  length("1.5-get-configuration-request-key", "GetConfiguration", "request", "6.19", "/key/1", 50, (value) => ({ key: ["Key", value] })),
  length("1.5-get-configuration-response-configuration-key-key", "GetConfiguration", "response", "7.22", "/configurationKey/1/key", 50, (key) => ({ configurationKey: [{ key: "Key", readonly: true }, { key, readonly: true }] })),
  length("1.5-get-configuration-response-configuration-key-value", "GetConfiguration", "response", "7.22", "/configurationKey/0/value", 500, (value) => ({ configurationKey: [{ key: "Key", readonly: true, value }] })),
  length("1.5-get-configuration-response-unknown-key", "GetConfiguration", "response", "6.20", "/unknownKey/0", 50, (value) => ({ unknownKey: [value] })),
  length("1.5-get-diagnostics-response-file-name", "GetDiagnostics", "response", "6.22", "/fileName", 255, (fileName) => ({ fileName })),
  length("1.5-send-local-list-request-hash", "SendLocalList", "request", "6.37", "/hash", 64, (hash) => ({ updateType: "Full", listVersion: 1, hash })),
  length("1.5-send-local-list-response-hash", "SendLocalList", "response", "6.38", "/hash", 64, (hash) => ({ status: "Accepted", hash })),
  length("1.5-status-notification-request-info", "StatusNotification", "request", "6.41", "/info", 50, status("info")),
  length("1.5-status-notification-request-vendor-error-code", "StatusNotification", "request", "6.41", "/vendorErrorCode", 50, status("vendorErrorCode")),
  length("1.5-status-notification-request-vendor-id", "StatusNotification", "request", "6.41", "/vendorId", 255, status("vendorId")),
];

/** Every rule: the lengths, and the only one that is not a length. */
export const divergenceCases: readonly DivergenceCase[] = [
  ...lengthCases,
  {
    id: "1.2-remote-start-transaction-connector-id",
    version: "1.2",
    action: "RemoteStartTransaction",
    kind: "request",
    section: "6.22",
    instancePath: "",
    keyword: "additionalProperties",
    category: "structure",
    code: "FormationViolation",
    marker: "918273645",
    broken: { idTag: "04A2B3C4", connectorId: 918273645 },
  },
];
