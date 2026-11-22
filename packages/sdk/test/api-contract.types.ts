import {
  call,
  connectMemory,
  inspectWire,
  onCall,
  onEvent,
  onSend,
  send,
  submit,
} from "../src/index.js";
import type { EndpointConfig, NegotiatedSession, Role, Session } from "../src/index.js";
import type { prototypeActions } from "../src/model/index.js";

type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
type Expect<T extends true> = T;
type Has<U, Member> = [Member] extends [U] ? true : false;

export type RoleUnion = Expect<Equal<Role, "cp" | "csms">>;
// @ts-expect-error "station" is no longer a role
export type NoLegacyRole = Expect<Has<Role, "station">>;
export type PrototypeRoles = Expect<Equal<keyof typeof prototypeActions, "cp" | "csms">>;
// @ts-expect-error "station" is no longer a role
export type NoLegacyPrototypeKey = (typeof prototypeActions)["station"];

declare const json16: Session<"1.6", "json", "cp">;
declare const soap16: Session<"1.6", "soap", "cp">;
declare const json201: Session<"2.0.1", "json", "cp">;
declare const json21: Session<"2.1", "json", "cp">;
declare const csms21: Session<"2.1", "json", "csms">;
declare const negotiated: NegotiatedSession;
declare const config: EndpointConfig;

const legacyBoot = { chargePointVendor: "Example", chargePointModel: "A" };
const modernBoot = {
  chargingStation: { model: "A", vendorName: "Example" },
  reason: "PowerUp",
} as const;
const stream = {
  id: 0,
  pending: 0,
  basetime: "2026-01-01T00:00:00Z",
  data: [{ t: 0, v: "1" }],
} as const;

async function contract() {
  await call(json16, "BootNotification", legacyBoot);
  await call(soap16, "BootNotification", legacyBoot);
  await submit(json201, "BootNotification", modernBoot).outcome;
  await call(json21, "BootNotification", modernBoot);
  await call(csms21, "Reset", { type: "ImmediateAndResume" });
  await send(json21, "NotifyPeriodicEventStream", stream);
  onCall(json16, "Reset", (request) => ({
    status: request.type === "Soft" ? "Accepted" : "Rejected",
  }));
  onSend(csms21, "NotifyPeriodicEventStream", (request) => {
    void request.data[0]?.v.toUpperCase();
  });
  onEvent(json21, "frame", (event) => {
    if (event.type === "frame") void event.direction;
  });
  const inspection = inspectWire('[2,"id","BootNotification",{}]');
  if (inspection.ok && inspection.frame[0] === 2) void inspection.frame[2].toLowerCase();
  const memory = connectMemory(
    { version: "2.1", binding: "json" },
    { version: "2.1", binding: "json" },
  );
  const memoryCp: Session<"2.1", "json", "cp"> = memory.cp;
  const memoryCsms: Session<"2.1", "json", "csms"> = memory.csms;
  void [memoryCp, memoryCsms];
  // @ts-expect-error "station" is no longer a role
  void memory.station;

  if (negotiated.version === "2.1" && negotiated.role === "cp") {
    await call(negotiated, "BootNotification", modernBoot);
    await send(negotiated, "NotifyPeriodicEventStream", stream);
  }
  if (negotiated.binding === "soap" && negotiated.role === "cp") {
    const version: "1.6" = negotiated.version;
    void version;
    await call(negotiated, "BootNotification", legacyBoot);
  }

  // @ts-expect-error The version and role have not been narrowed.
  await call(negotiated, "BootNotification", legacyBoot);
  // @ts-expect-error Endpoint configuration is a pre-negotiation value.
  await call(config, "BootNotification", legacyBoot);
  // @ts-expect-error A structural object cannot manufacture a negotiated session.
  await call({ version: "1.6", binding: "json", role: "cp" }, "BootNotification", legacyBoot);
  // @ts-expect-error Copying the public metadata cannot copy the session identity.
  await call({ ...json16 }, "BootNotification", legacyBoot);
  // @ts-expect-error The two in-memory peers must select the same profile.
  connectMemory({ version: "1.6", binding: "json" }, { version: "2.1", binding: "json" });
  // @ts-expect-error Session metadata is immutable.
  json16.role = "cp";
  // @ts-expect-error OCPP 2.x has no SOAP binding.
  const invalid: Session<"2.1", "soap", "cp"> = json21;
  void invalid;
  // @ts-expect-error OCPP 2.x has no SOAP binding in offered profiles.
  connectMemory({ version: "2.1", binding: "soap" }, { version: "2.1", binding: "soap" });
  // @ts-expect-error SOAP has a compile-time contract in M0.
  connectMemory({ version: "1.6", binding: "soap" }, { version: "1.6", binding: "soap" });
  // @ts-expect-error A 2.x payload cannot be submitted on OCPP 1.6.
  await call(json16, "BootNotification", modernBoot);
  // @ts-expect-error A legacy payload cannot be submitted on OCPP 2.0.1.
  await call(json201, "BootNotification", legacyBoot);
  // @ts-expect-error Reset is a CSMS-initiated CALL.
  await call(json21, "Reset", { type: "Immediate" });
  // @ts-expect-error A station cannot register its own outgoing BootNotification.
  onCall(json16, "BootNotification", () => ({ status: "Accepted", currentTime: "", interval: 0 }));
  // @ts-expect-error An incoming handler must return the matching response.
  onCall(json16, "Reset", () => ({ status: "Pending" }));
  // @ts-expect-error OCPP 1.6 has no SEND message.
  await send(json16, "NotifyPeriodicEventStream", stream);
  // @ts-expect-error OCPP 2.0.1 has no SEND message.
  await send(json201, "NotifyPeriodicEventStream", stream);
  // @ts-expect-error Only the station may send NotifyPeriodicEventStream.
  await send(csms21, "NotifyPeriodicEventStream", stream);
  // @ts-expect-error BootNotification is a CALL.
  await send(json21, "BootNotification", modernBoot);
  // @ts-expect-error NotifyPeriodicEventStream is a SEND.
  await call(json21, "NotifyPeriodicEventStream", stream);
  // @ts-expect-error A SEND handler has no response.
  onSend(csms21, "NotifyPeriodicEventStream", async () => ({ status: "Accepted" }));
}

void contract;
