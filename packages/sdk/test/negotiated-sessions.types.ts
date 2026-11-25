// Offers, endpoints and the sessions a negotiation gives. Positive and negative
// type tests.
import { call, connectMemory, createCsms, createStation, defineOffer, send } from "../src/index.js";
import type {
  Endpoint,
  NegotiatedSession,
  NegotiationFailure,
  Offer,
  Session,
  SessionOf,
  Version,
} from "../src/index.js";
import type { VendorActions } from "../src/rpc/actions.js";
import type { SessionWith } from "../src/rpc/session.js";
import { defineAction } from "../src/validation/index.js";
import type { ActionDescriptor, ValidationExtensions } from "../src/validation/index.js";
import { schemas as schemas12 } from "../src/validation/v12.js";
import { schemas as schemas15 } from "../src/validation/v15.js";
import { schemas as schemas16 } from "../src/validation/v16.js";
import { schemas as schemas201 } from "../src/validation/v201.js";
import { schemas as schemas21 } from "../src/validation/v21.js";

type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
type Expect<T extends true> = T;

const schema = { $schema: "http://json-schema.org/draft-04/schema#", type: "object" } as const;
const routes = [{ sender: "csms", receiver: "station" }] as const;
const ping = defineAction<"VendorPing", { at: string }, { ok: boolean }>({
  action: "VendorPing",
  request: schema,
  response: schema,
  routes,
});
type Ping = typeof ping;
type Pong = ActionDescriptor<"VendorPong", { at: string }, { ok: boolean }>;

const json = { binding: "json" } as const;
const offer16 = defineOffer({ ...json, version: "1.6", schemas: schemas16 });
const offer201 = defineOffer({ ...json, version: "2.0.1", schemas: schemas201 });
const offer21 = defineOffer({ ...json, version: "2.1", schemas: schemas21 });
const vendor16 = defineOffer({
  ...json,
  version: "1.6",
  schemas: schemas16,
  extensions: { actions: [ping] },
});
export type Offered = Expect<Equal<typeof offer16, Offer<"1.6">>>;
export type OfferedVendor = Expect<Equal<typeof vendor16, Offer<"1.6", "json", Ping>>>;
// Registries whose names are not known add no vendor action.
declare const registries: ValidationExtensions<"1.6">;
const unnamed16 = defineOffer({
  ...json,
  version: "1.6",
  schemas: schemas16,
  extensions: registries,
});
export type OfferedUnnamed = Expect<Equal<typeof unnamed16, Offer<"1.6">>>;

const station = createStation({ offers: [offer21, vendor16] });
const csms = createCsms({ offers: [offer16, offer201, offer21] });
const csms16 = createCsms({ offers: [offer16] });
const csms201 = createCsms({ offers: [offer201] });

// The sessions of an endpoint, one per offer.
export type Sessions = Expect<
  Equal<
    SessionOf<typeof station>,
    Session<"2.1", "json", "station"> | Session<"1.6", "json", "station", Ping>
  >
>;
export type SessionsOfAnyEndpoint = Expect<
  Equal<SessionOf<typeof csms16>, Session<"1.6", "json", "csms">>
>;
type EitherOffer = Endpoint<"station", readonly [Offer<"1.6" | "2.1", "json", Ping>]>;
export type SessionsOfUnionOffer = Expect<
  Equal<
    SessionOf<EitherOffer>,
    Session<"1.6", "json", "station", Ping> | Session<"2.1", "json", "station", Ping>
  >
>;
export type SessionsOfUnionEndpoint = Expect<
  Equal<
    SessionOf<typeof csms16 | typeof csms201>,
    Session<"1.6", "json", "csms"> | Session<"2.0.1", "json", "csms">
  >
>;

const boot = { chargePointVendor: "Example", chargePointModel: "A" };
const boot2 = {
  chargingStation: { model: "A", vendorName: "Example" },
  reason: "PowerUp",
} as const;

async function single() {
  const result = connectMemory(station, csms16);
  if (!result.ok) {
    const failure: NegotiationFailure = result.error;
    const kind: "no-common-offer" = failure.kind;
    const versions: readonly Version[] = [...failure.station, ...failure.csms];
    // @ts-expect-error The versions of a failure are immutable.
    failure.station.push("1.6");
    return [kind, versions];
  }
  // Each session keeps the vendor actions of its own offer.
  const own: Session<"1.6", "json", "station", Ping> = result.value.station;
  // @ts-expect-error The CSMS has no registry for the vendor action of the station.
  const gained: Session<"1.6", "json", "csms", Ping> = result.value.csms;
  // The intersection has one version: no narrowing is needed.
  await call(result.value.station, "BootNotification", boot);
  await call(result.value.csms, "Reset", { type: "Soft" });
  // @ts-expect-error A 2.x payload cannot be submitted on OCPP 1.6.
  await call(result.value.station, "BootNotification", boot2);
  // @ts-expect-error A session is not replaced.
  result.value.station = own;
  return [own, gained];
}

async function several() {
  const result = connectMemory(station, csms);
  if (!result.ok) return;
  const session = result.value.station;
  const both: Expect<Equal<typeof session.version, "1.6" | "2.1">> = true;
  // @ts-expect-error The version has not been narrowed.
  await call(session, "BootNotification", boot);
  if (session.version === "2.1") {
    await call(session, "BootNotification", boot2);
    // @ts-expect-error A 1.6 payload cannot be submitted on OCPP 2.1.
    await call(session, "BootNotification", boot);
  } else {
    await call(session, "BootNotification", boot);
    // @ts-expect-error OCPP 1.6 has no SEND message.
    await send(session, "NotifyPeriodicEventStream", {} as never);
  }
  return both;
}

// Nothing is known of which version of the offer is selected.
function unionOffer(either: EitherOffer, csms1621: typeof csms) {
  const one = connectMemory(either, csms16);
  if (one.ok) {
    const version: "1.6" = one.value.station.version;
    void version;
  }
  const two = connectMemory(either, csms1621);
  if (two.ok) {
    const version: Expect<Equal<typeof two.value.csms.version, "1.6" | "2.1">> = true;
    // @ts-expect-error Either version may have been selected.
    const narrowed: "1.6" = two.value.station.version;
    void [version, narrowed];
  }
}

function disjoint() {
  const result = connectMemory(csmsless, csms201);
  if (result.ok) {
    const none: [never, never] = [result.value.station, result.value.csms];
    void none;
  }
}
declare const csmsless: Endpoint<"station", readonly [Offer<"1.6">]>;

// Vendor actions are forgotten, never gained.
declare const plain: Session<"1.6", "json", "station">;
declare const pinging: Session<"1.6", "json", "station", Ping>;
declare const untyped: Session<"1.6", "json", "station", ActionDescriptor<"VendorPing">>;
declare const rich: Session<"1.6", "json", "station", Ping | Pong>;
function vendorActions<X extends ActionDescriptor>(generic: Session<"1.6", "json", "station", X>) {
  const forgotten: Session<"1.6", "json", "station">[] = [pinging, rich, generic];
  const negotiated: NegotiatedSession[] = [plain, pinging, rich, generic];
  const fewer: Session<"1.6", "json", "station", Ping> = rich;
  // @ts-expect-error A session without the registry does not gain its actions.
  const gained: Session<"1.6", "json", "station", Ping> = plain;
  // @ts-expect-error A session does not gain one action from the other.
  const other: Session<"1.6", "json", "station", Pong> = pinging;
  // @ts-expect-error A session does not gain the actions of another descriptor.
  const more: Session<"1.6", "json", "station", Ping | Pong> = pinging;
  // @ts-expect-error The payloads of an action do not change.
  const retyped: Session<"1.6", "json", "station", ActionDescriptor<"VendorPing">> = pinging;
  // @ts-expect-error Payloads of no known type do not become typed.
  const typed: Session<"1.6", "json", "station", Ping> = untyped;
  // @ts-expect-error Vendor actions do not make up for the role.
  const role: Session<"1.6", "json", "csms"> = pinging;
  // @ts-expect-error A negotiated session has no vendor action.
  const widened: typeof pinging = negotiated[0] as NegotiatedSession;
  // @ts-expect-error A structural object is not a session, with vendor actions either.
  const forged: typeof pinging = { version: "1.6", binding: "json", role: "station" };
  // @ts-expect-error A copy of a session is not a session.
  const copied: typeof pinging = { ...pinging };
  return [forgotten, fewer, gained, other, more, retyped, typed, role, widened, forged, copied];
}

// A name that is not settled, or that the catalog of the version has, adds nothing.
type PlainSession = Session<"1.6", "json", "station">;
type With<Name extends string> = Session<"1.6", "json", "station", ActionDescriptor<Name>>;
export type AnyName = Expect<Equal<With<string>, PlainSession>>;
export type TemplateName = Expect<Equal<With<`Vendor${string}`>, PlainSession>>;
export type UnionName = Expect<Equal<With<"VendorPing" | "VendorPong">, PlainSession>>;
export type CatalogName = Expect<Equal<With<"Reset">, PlainSession>>;
export type CatalogNameOf21 = Expect<
  Equal<VendorActions<"2.1", ActionDescriptor<"NotifyPeriodicEventStream">>, never>
>;
export type LiteralName = Expect<Equal<Equal<With<"VendorPing">, PlainSession>, false>>;
// What a session types can be read back from it.
type VendorOf<S> = S extends SessionWith<"1.6", "json", "station", infer Vendor> ? Vendor : never;
export type ReadBack = Expect<Equal<VendorOf<typeof pinging>, VendorActions<"1.6", Ping>>>;
export type ReadBackNone = Expect<Equal<VendorOf<typeof plain>, never>>;

// Offers forget and never gain either, so an endpoint takes them all.
function offers() {
  const forgotten: Offer<"1.6"> = vendor16;
  // @ts-expect-error An offer without the registry does not gain its actions.
  const gained: Offer<"1.6", "json", Ping> = offer16;
  // @ts-expect-error A structural object is not an offer.
  const forged: Offer<"1.6"> = { version: "1.6", binding: "json" };
  // @ts-expect-error A copy of an offer is not an offer.
  const copied: Offer<"1.6"> = { ...offer16 };
  // @ts-expect-error An offer of one version is not an offer of another.
  const other: Offer<"2.1"> = offer16;
  // @ts-expect-error Offer metadata is immutable.
  offer16.version = "1.6";
  return [forgotten, gained, forged, copied, other];
}

// @ts-expect-error The profile of an offer is JSON.
export type Soap = Offer<"1.6", "soap">;
// @ts-expect-error OCPP 1.2 is not offered.
export type Offer12 = Offer<"1.2">;
// @ts-expect-error OCPP 1.5 is not offered.
export type Offer15 = Offer<"1.5">;

function definitions() {
  // @ts-expect-error OCPP 1.2 is not offered.
  defineOffer({ ...json, version: "1.2", schemas: schemas12 });
  // @ts-expect-error OCPP 1.5 is not offered.
  defineOffer({ ...json, version: "1.5", schemas: schemas15 });
  // @ts-expect-error SOAP is not offered.
  defineOffer({ version: "1.6", binding: "soap", schemas: schemas16 });
  // @ts-expect-error OCPP 2.x has no SOAP binding.
  defineOffer({ version: "2.1", binding: "soap", schemas: schemas21 });
  // @ts-expect-error The schemas are of the version.
  defineOffer({ ...json, version: "1.6", schemas: schemas201 });
  // @ts-expect-error An offer has schemas.
  defineOffer({ ...json, version: "1.6" });
  const reset = defineAction({ ...ping, action: "Reset" });
  // @ts-expect-error An action of the catalog is not an extension.
  defineOffer({ ...json, version: "1.6", schemas: schemas16, extensions: { actions: [reset] } });
  // @ts-expect-error OCPP 1.6 has no CustomData.
  defineOffer({ ...json, version: "1.6", schemas: schemas16, extensions: { customData: [] } });
}

function endpoints(list: Offer<"1.6">[], anyStation: Endpoint<"station", readonly [Offer<"1.6">]>) {
  // @ts-expect-error An endpoint has at least one offer.
  createStation({ offers: [] });
  // @ts-expect-error A list may be empty.
  createCsms({ offers: list });
  // @ts-expect-error An offer is created with defineOffer.
  createStation({ offers: [{ version: "1.6", binding: "json" }] });
  // @ts-expect-error A clock has a date too.
  createStation({ offers: [offer16], clock: { now: () => 0 } });
  // @ts-expect-error The two endpoints are in the wrong order.
  connectMemory(csms, station);
  // @ts-expect-error A station does not connect to a station.
  connectMemory(station, station);
  // @ts-expect-error A structural object is not an endpoint.
  connectMemory({ role: "station" }, csms);
  // @ts-expect-error A copy of an endpoint is not an endpoint.
  connectMemory({ ...station }, csms);
  // @ts-expect-error The identity is a string.
  connectMemory(station, csms, { identity: 1 });
  // @ts-expect-error The memory transport has no other option.
  connectMemory(station, csms, { link: {} });
  connectMemory(anyStation, csms, { identity: "CP-1" });
  // @ts-expect-error An endpoint is not a session.
  void call(station, "BootNotification", boot);
  // @ts-expect-error Endpoint metadata is immutable.
  station.role = "station";
  // @ts-expect-error An endpoint does not gain an offer.
  const gained: Endpoint<"station", readonly [Offer<"1.6">, Offer<"2.1">]> = anyStation;
  return gained;
}

void [single, several, unionOffer, disjoint, vendorActions, offers, definitions, endpoints];
