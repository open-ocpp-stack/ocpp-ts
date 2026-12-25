// A station and a CSMS of one version, with the handlers and the calls of a
// charging session.
import {
  call,
  callError,
  createCsms,
  createStation,
  defineOffer,
  onCall,
  onCalls,
  onEvent,
} from "@open-ocpp-stack/ocpp-ts/rpc";
import type { Session, SessionOf } from "@open-ocpp-stack/ocpp-ts/rpc";
import { schemas } from "@open-ocpp-stack/ocpp-ts/validation/v16";

const offer = defineOffer({ version: "1.6", binding: "json", schemas });
export const station = createStation({ offers: [offer] });
export const csms = createCsms({ offers: [offer] });

export function serveStation(session: SessionOf<typeof csms>, now: () => string) {
  let transactionId = 0;
  onEvent(session, "frame", (event) => void event.type);
  return onCalls(session, {
    Authorize: ({ idTag }) => ({ idTagInfo: { status: idTag === "" ? "Invalid" : "Accepted" } }),
    BootNotification: () => ({ status: "Accepted", currentTime: now(), interval: 300 }),
    DataTransfer: () => ({ status: "UnknownVendorId" }),
    Heartbeat: async () => ({ currentTime: now() }),
    MeterValues: () => ({}),
    StartTransaction: () => ({
      transactionId: (transactionId += 1),
      idTagInfo: { status: "Accepted" },
    }),
    StatusNotification: () => ({}),
    StopTransaction: ({ transactionId: stopped }) =>
      stopped === transactionId ? {} : callError("PropertyConstraintViolation"),
  });
}

export async function charge(session: Session<"1.6", "json", "station">, now: () => string) {
  onCall(session, "Reset", ({ type }) => ({ status: type === "Soft" ? "Accepted" : "Rejected" }));
  onCall(session, "RemoteStartTransaction", () => ({ status: "Accepted" }));
  onCall(session, "RemoteStopTransaction", () => ({ status: "Accepted" }));
  const boot = await call(session, "BootNotification", {
    chargePointVendor: "V",
    chargePointModel: "M",
  });
  if (!boot.ok) return boot.error.kind;
  await call(session, "StatusNotification", {
    connectorId: 1,
    errorCode: "NoError",
    status: "Available",
  });
  const started = await call(session, "StartTransaction", {
    connectorId: 1,
    idTag: "TAG",
    meterStart: 0,
    timestamp: now(),
  });
  if (!started.ok) return started.error.kind;
  const { transactionId } = started.value;
  await call(session, "MeterValues", {
    connectorId: 1,
    transactionId,
    meterValue: [{ timestamp: now(), sampledValue: [{ value: "10" }] }],
  });
  const stopped = await call(session, "StopTransaction", {
    transactionId,
    meterStop: 10,
    timestamp: now(),
  });
  return stopped.ok ? stopped.value.idTagInfo?.status : stopped.error.kind;
}
