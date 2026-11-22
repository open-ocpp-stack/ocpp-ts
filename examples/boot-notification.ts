import * as sdk from "@open-ocpp-stack/ocpp-ts";
import * as model from "@open-ocpp-stack/ocpp-ts/model";
import { call, onCall, type Session } from "@open-ocpp-stack/ocpp-ts/rpc";
import { connectMemory } from "@open-ocpp-stack/ocpp-ts/transports/memory";
import * as wire from "@open-ocpp-stack/ocpp-ts/wire";

const descriptor = { version: "1.6", binding: "json" } as const satisfies model.JsonProfile;
const { station, csms } = connectMemory(descriptor, descriptor);
const session: Session<"1.6", "json", "station"> = station;
const unregister = onCall(csms, "BootNotification", (request) => ({
  status: request.chargePointVendor === "Example Vendor" ? "Accepted" : "Rejected",
  interval: 60,
  currentTime: "2026-11-21T00:00:00Z",
}));

const result = await call(session, "BootNotification", {
  chargePointVendor: "Example Vendor",
  chargePointModel: "Example Station",
});
unregister();

if (!result.ok || result.value.status !== "Accepted" || result.value.interval !== 60) {
  throw new Error("BootNotification failed: " + JSON.stringify(result));
}
if (sdk.call !== call || typeof wire.decodeFrame !== "function" || !model.prototypeActions) {
  throw new Error("Public exports failed to load");
}
console.log(JSON.stringify(result.value));
