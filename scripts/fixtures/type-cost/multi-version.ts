// A CSMS and a station of the three OCA JSON editions, which narrow the
// negotiated session before they use it.
import {
  call,
  createCsms,
  createStation,
  defineOffer,
  onCalls,
} from "@open-ocpp-stack/ocpp-ts/rpc";
import type { SessionOf } from "@open-ocpp-stack/ocpp-ts/rpc";
import { schemas as schemas16 } from "@open-ocpp-stack/ocpp-ts/validation/v16";
import { schemas as schemas201 } from "@open-ocpp-stack/ocpp-ts/validation/v201";
import { schemas as schemas21 } from "@open-ocpp-stack/ocpp-ts/validation/v21";

const offer16 = defineOffer({ version: "1.6", binding: "json", schemas: schemas16 });
const offer201 = defineOffer({ version: "2.0.1", binding: "json", schemas: schemas201 });
const offer21 = defineOffer({ version: "2.1", binding: "json", schemas: schemas21 });
export const station = createStation({ offers: [offer21, offer201, offer16] });
export const csms = createCsms({ offers: [offer21, offer201, offer16] });

export function serve(session: SessionOf<typeof csms>, now: () => string) {
  switch (session.version) {
    case "1.6":
      return onCalls(session, {
        BootNotification: () => ({ status: "Accepted", currentTime: now(), interval: 300 }),
        Heartbeat: () => ({ currentTime: now() }),
        StatusNotification: () => ({}),
      });
    case "2.0.1":
      return onCalls(session, {
        BootNotification: () => ({ status: "Accepted", currentTime: now(), interval: 300 }),
        Heartbeat: () => ({ currentTime: now() }),
        StatusNotification: () => ({}),
        TransactionEvent: () => ({}),
      });
    case "2.1":
      return onCalls(session, {
        BootNotification: () => ({ status: "Accepted", currentTime: now(), interval: 300 }),
        Heartbeat: () => ({ currentTime: now() }),
        StatusNotification: () => ({}),
        TransactionEvent: () => ({}),
      });
  }
}

export async function reset(session: SessionOf<typeof csms>) {
  if (session.version === "1.6") return (await call(session, "Reset", { type: "Soft" })).ok;
  if (session.version === "2.0.1") return (await call(session, "Reset", { type: "OnIdle" })).ok;
  return (await call(session, "Reset", { type: "ImmediateAndResume" })).ok;
}

export async function boot(session: SessionOf<typeof station>) {
  if (session.version === "1.6") {
    return call(session, "BootNotification", { chargePointVendor: "V", chargePointModel: "M" });
  }
  const request = { reason: "PowerUp", chargingStation: { vendorName: "V", model: "M" } } as const;
  if (session.version === "2.0.1") return call(session, "BootNotification", request);
  return call(session, "BootNotification", request);
}
