// Smoke checks on the generated payload types, through the type-only
// ./model/v12, ./model/v15, ./model/v16, ./model/v201 and ./model/v21 entry points.
import type { BootNotificationResponse as BootResponse12 } from "../src/model/v12.js";
import type { DataTransferRequest as DataTransfer15 } from "../src/model/v15.js";
import type { HeartbeatRequest, BootNotificationRequest as Boot16 } from "../src/model/v16.js";
import type { CustomDataType, ResetRequest as Reset201 } from "../src/model/v201.js";
import type * as v201 from "../src/model/v201.js";
import type { ResetRequest as Reset21 } from "../src/model/v21.js";
import type * as v21 from "../src/model/v21.js";

type Mutual<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
type Expect<T extends true> = T;

export const bootResponse12: BootResponse12 = { status: "Accepted", heartbeatInterval: 60 };
// @ts-expect-error interval is the OCPP 1.6 name of heartbeatInterval
export const bootInterval12: BootResponse12 = { status: "Accepted", interval: 60 };
export const transfer15: DataTransfer15 = { vendorId: "acme", data: "x" };
// @ts-expect-error vendorId is required
export const transferWithoutVendor15: DataTransfer15 = { data: "x" };

export const boot16: Boot16 = { chargePointVendor: "Vendor", chargePointModel: "Model" };
// @ts-expect-error chargePointModel is required
export const bootWithoutModel: Boot16 = { chargePointVendor: "Vendor" };
// @ts-expect-error additionalProperties: false closes the request
export const bootWithExtra: Boot16 = { chargePointVendor: "V", chargePointModel: "M", extra: 1 };

export const heartbeat: HeartbeatRequest = {};
// @ts-expect-error an empty closed object accepts no property
export const heartbeatWithExtra: HeartbeatRequest = { extra: 1 };

export const reset21: Reset21 = { type: "ImmediateAndResume" };
// @ts-expect-error ImmediateAndResume is new in OCPP 2.1
export const reset201: Reset201 = { type: "ImmediateAndResume" };
// @ts-expect-error exactOptionalPropertyTypes rejects an explicit undefined
export const resetUndefined: Reset201 = { type: "Immediate", evseId: undefined };

export const custom: CustomDataType = { vendorId: "acme", anything: [1, 2] };

// 2.0.1 and 2.1 only differ by validation-only keywords for these payloads.
export type Same2x = [
  Expect<Mutual<v201.BootNotificationRequest, v21.BootNotificationRequest>>,
  Expect<Mutual<v201.BootNotificationResponse, v21.BootNotificationResponse>>,
  Expect<Mutual<v201.ResetResponse, v21.ResetResponse>>,
];
