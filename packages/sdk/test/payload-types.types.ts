// Smoke checks on the generated payload types, through the type-only
// ./model/v16, ./model/v201 and ./model/v21 entry points.
import type { HeartbeatRequest, BootNotificationRequest as Boot16 } from "../src/model/v16.js";
import type { CustomDataType, ResetRequest as Reset201 } from "../src/model/v201.js";
import type { ResetRequest as Reset21 } from "../src/model/v21.js";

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
