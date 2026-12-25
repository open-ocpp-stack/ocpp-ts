// The payload types of one version, by entry point and by action name.
import type { RequestOf, ResponseOf } from "@open-ocpp-stack/ocpp-ts/model";
import type { BootNotificationRequest } from "@open-ocpp-stack/ocpp-ts/model/v16";

export const boot: BootNotificationRequest = { chargePointVendor: "V", chargePointModel: "M" };
export const same: RequestOf<"1.6", "BootNotification"> = boot;
export const accepted: ResponseOf<"1.6", "BootNotification"> = {
  status: "Accepted",
  currentTime: "2026-01-01T00:00:00Z",
  interval: 300,
};
