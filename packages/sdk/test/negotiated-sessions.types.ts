// Offers, endpoints and the sessions a negotiation gives. Positive and negative
// type tests.
import {
  call,
  connectMemory,
  createCsms,
  createStation,
  defineOffer,
  onCall,
  send,
} from "../src/index.js";
import type * as v12 from "../src/model/v12.js";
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
import { createVirtualTime } from "../src/testing/index.js";
import { createMemoryLink } from "../src/transports/memory.js";
import { defineAction } from "../src/validation/index.js";
import type { ActionDescriptor, ValidationExtensions } from "../src/validation/index.js";
import { schemas as schemas12 } from "../src/validation/v12.js";
import { schemas as schemas15 } from "../src/validation/v15.js";
import { schemas as schemas16 } from "../src/validation/v16.js";
import { schemas as schemas201 } from "../src/validation/v201.js";
import { schemas as schemas21 } from "../src/validation/v21.js";
import { bindingOffer16 } from "./binding-offer.js";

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

// The level of the specification divergences: on OCPP 1.2 and 1.5 only.
const blocking15 = defineOffer({
  ...json,
  version: "1.5",
  schemas: schemas15,
  specificationDivergences: "block",
});
export type OfferedBlocking = Expect<Equal<typeof blocking15, Offer<"1.5">>>;
defineOffer({ ...json, version: "1.2", schemas: schemas12, specificationDivergences: "ignore" });
defineOffer({ ...json, version: "1.5", schemas: schemas15, specificationDivergences: "warn" });
defineOffer({
  ...json,
  version: "1.5",
  schemas: schemas15,
  // @ts-expect-error A level is one of ignore, warn and block.
  specificationDivergences: "strict",
});
defineOffer({
  ...json,
  version: "1.6",
  schemas: schemas16,
  // @ts-expect-error OCPP 1.6 has no specification divergences.
  specificationDivergences: "warn",
});
defineOffer({
  ...json,
  version: "2.0.1",
  schemas: schemas201,
  // @ts-expect-error OCPP 2.0.1 has no specification divergences.
  specificationDivergences: "block",
});
defineOffer({
  ...json,
  version: "2.1",
  schemas: schemas21,
  // @ts-expect-error OCPP 2.1 has no specification divergences.
  specificationDivergences: "ignore",
});
// An offer whose version may be one without divergences does not take a level.
declare const version15or16: "1.5" | "1.6";
declare const schemas15or16: Parameters<typeof defineOffer<"1.5" | "1.6">>[0]["schemas"];
defineOffer({
  ...json,
  version: version15or16,
  schemas: schemas15or16,
  // @ts-expect-error OCPP 1.6 has no specification divergences.
  specificationDivergences: "warn",
});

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
    // @ts-expect-error The link may have ended too.
    const anyFailure: NegotiationFailure = result.error;
    void anyFailure;
    if (result.error.kind === "disconnected") {
      const cause: Expect<Equal<typeof result.error.cause, unknown>> = true;
      // @ts-expect-error The versions come with a failed negotiation.
      return [cause, result.error.station];
    }
    // @ts-expect-error The cause comes with a link that has ended.
    void result.error.cause;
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

const unlinked = () => connectMemory(station, csms);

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

// No generic parameter makes a session, an offer or an endpoint gain an action,
// except through indexed accesses (`Station<T["d"]>` to `Station<U["d"]>`), which
// TypeScript itself assigns to each other for unrelated `T` and `U`.
type Station<X extends ActionDescriptor> = Session<"1.6", "json", "station", X>;
type Offering<X extends ActionDescriptor> = Offer<"1.6", "json", X>;
type EndpointOf<X extends ActionDescriptor> = Endpoint<"station", readonly [Offering<X>]>;
declare const unnamed: Station<ActionDescriptor>;
function genericSessions<
  X extends ActionDescriptor,
  Y extends ActionDescriptor,
  Narrow extends X,
  P extends Ping,
>(generic: Station<X>, other: Station<Y>, pings: Station<P>) {
  const same: Station<X> = generic;
  const forgotten: PlainSession[] = [generic, pings];
  // @ts-expect-error A session does not gain the actions of a generic registry.
  const gained: Station<X> = plain;
  // @ts-expect-error Nor when the registry extends a named descriptor.
  const ping: Station<P> = plain;
  // @ts-expect-error A named action does not become those of a generic registry.
  const fromPing: Station<P> = pinging;
  // @ts-expect-error Nor of any registry.
  const anyFromPing: Station<X> = pinging;
  // @ts-expect-error The actions of an unnamed registry do not become those of another.
  const fromUnnamed: Station<X> = unnamed;
  // @ts-expect-error The actions of a generic registry do not become those of another.
  const retyped: Station<Y> = generic;
  // @ts-expect-error In the other direction either.
  const retypedBack: Station<X> = other;
  // @ts-expect-error Nor of a narrower one.
  const narrowed: Station<Narrow> = generic;
  // @ts-expect-error Nor of a wider one.
  const widened: Station<X> = null as unknown as Station<Narrow>;
  // @ts-expect-error The registry may be empty: it has no named action to keep.
  const named: Station<Ping> = pings;
  return [
    [same, forgotten, gained, ping, fromPing, anyFromPing, fromUnnamed],
    [retyped, retypedBack, narrowed, widened, named],
  ];
}

function genericOffers<
  X extends ActionDescriptor,
  Y extends ActionDescriptor,
  Narrow extends X,
  P extends Ping,
>(generic: Offering<X>, pings: Offering<P>, unnamedOffer: Offering<ActionDescriptor>) {
  const same: Offering<X> = generic;
  const forgotten: Offer<"1.6">[] = [generic, pings];
  // @ts-expect-error An offer does not gain the actions of a generic registry.
  const gained: Offering<X> = offer16;
  // @ts-expect-error Nor when the registry extends a named descriptor.
  const ping: Offering<P> = offer16;
  // @ts-expect-error A named action does not become those of a generic registry.
  const fromPing: Offering<P> = vendor16;
  // @ts-expect-error The actions of an unnamed registry do not become those of another.
  const fromUnnamed: Offering<X> = unnamedOffer;
  // @ts-expect-error The actions of a generic registry do not become those of another.
  const retyped: Offering<Y> = generic;
  // @ts-expect-error Nor of a narrower one.
  const narrowed: Offering<Narrow> = generic;
  return [same, forgotten, gained, ping, fromPing, fromUnnamed, retyped, narrowed];
}

function genericEndpoints<X extends ActionDescriptor, Y extends ActionDescriptor, P extends Ping>(
  generic: EndpointOf<X>,
  pings: EndpointOf<P>,
  session: SessionOf<typeof plainStation>,
) {
  const forgotten: Endpoint<"station", readonly [Offer<"1.6">]>[] = [generic, pings];
  // @ts-expect-error An endpoint does not gain the actions of a generic registry.
  const gained: EndpointOf<X> = plainStation;
  // @ts-expect-error Nor when the registry extends a named descriptor.
  const ping: EndpointOf<P> = plainStation;
  // @ts-expect-error The actions of a generic registry do not become those of another.
  const retyped: EndpointOf<Y> = generic;
  // @ts-expect-error The session of an endpoint does not gain them either.
  const ofEndpoint: SessionOf<EndpointOf<X>> = session;
  // @ts-expect-error Nor when the registry extends a named descriptor.
  const ofPing: SessionOf<EndpointOf<P>> = session;
  return [forgotten, gained, ping, retyped, ofEndpoint, ofPing];
}
declare const plainStation: Endpoint<"station", readonly [Offer<"1.6">]>;

// A session that has a generic registry forgets all of it, or nothing.
function partlyGeneric<X extends ActionDescriptor>(both: Station<X | Ping>) {
  const forgotten: PlainSession = both;
  // @ts-expect-error The compiler does not tell the generic part from a wider registry.
  const part: Station<X> = both;
  // @ts-expect-error A session does not gain the generic part of a registry.
  const gained: Station<X | Ping> = pinging;
  // @ts-expect-error Nor its named part.
  const named: Station<X | Ping> = null as unknown as Station<X>;
  return [forgotten, part, gained, named];
}

async function genericCalls<X extends ActionDescriptor>(generic: Station<X>) {
  await call(generic, "Heartbeat", {});
  // @ts-expect-error A registry that is not known has no action to call.
  await call(generic, "VendorPing", { at: "now" });
  // @ts-expect-error What tells a generic registry apart is not an action.
  await call(generic, "registered", {});
}

// OCPP 1.2, 1.5 and 1.6 are offered on SOAP too, for the transport of the SOAP package (ADR 0019, #55).
export type Soap = Offer<"1.6", "soap">;
// OCPP 1.2 and 1.5 are offered on the derived JSON binding (ADR 0008).
export type Offer12 = Offer<"1.2">;
export type Offer15 = Offer<"1.5">;
export type Soap12 = Offer<"1.2", "soap">;
export type Soap15 = Offer<"1.5", "soap">;
// @ts-expect-error OCPP 2.0.1 has no SOAP offer.
export type Soap201 = Offer<"2.0.1", "soap">;

function definitions() {
  defineOffer({ ...json, version: "1.2", schemas: schemas12 });
  defineOffer({ ...json, version: "1.5", schemas: schemas15 });
  // @ts-expect-error The schemas of OCPP 1.5 are not those of 1.2.
  defineOffer({ ...json, version: "1.2", schemas: schemas15 });
  // @ts-expect-error OCPP 1.5 has no SOAP offer.
  defineOffer({ version: "1.5", binding: "soap", schemas: schemas15 });
  // @ts-expect-error defineOffer is JSON-only: a SOAP offer is defineSoapOffer's (ADR 0020).
  defineOffer({ version: "1.6", binding: "soap", schemas: schemas16 });
  const soap: Offer<"1.6", "soap"> = bindingOffer16();
  // @ts-expect-error A SOAP offer is no JSON offer.
  const _notJson: Offer<"1.6"> = soap;
  const json201 = defineOffer({ ...json, version: "2.0.1", schemas: schemas201 });
  // @ts-expect-error createStation takes JSON offers; a SOAP endpoint is the SOAP package's.
  createStation({ offers: [soap, json201] });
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
  const linked = connectMemory(station, csms, { identity: "CP-1", link: createMemoryLink() });
  const sameFailure: Expect<Equal<typeof linked, ReturnType<typeof unlinked>>> = true;
  void sameFailure;
  // @ts-expect-error An empty object is not a link.
  connectMemory(station, csms, { link: {} });
  // @ts-expect-error An end of a link is not a link.
  connectMemory(station, csms, { link: createMemoryLink().station });
  // @ts-expect-error A link is not null.
  connectMemory(station, csms, { link: null });
  // @ts-expect-error The memory transport has no other option.
  connectMemory(station, csms, { scheduler: createVirtualTime().scheduler });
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
void [genericSessions, genericOffers, genericEndpoints, partlyGeneric, genericCalls];

// OCPP 1.2 and 1.5 sessions, on the derived JSON binding (ADR 0008), are typed
// by their own model.
const offer12 = defineOffer({ ...json, version: "1.2", schemas: schemas12 });
const offer15 = defineOffer({ ...json, version: "1.5", schemas: schemas15 });

async function legacySessions() {
  const connected = connectMemory(
    createStation({ offers: [offer12, offer15] }),
    createCsms({ offers: [offer15, offer12] }),
  );
  if (!connected.ok) return;
  const { station, csms } = connected.value;
  if (station.version !== "1.2" || csms.version !== "1.2") return;
  const booted = await call(station, "BootNotification", {
    chargePointVendor: "Example",
    chargePointModel: "A",
  });
  if (booted.ok) {
    const interval: number | undefined = booted.value.heartbeatInterval;
    // @ts-expect-error The `interval` of a BootNotification response is 1.6 only.
    void booted.value.interval;
    void interval;
  }
  onCall(csms, "BootNotification", (request) => {
    const typed: v12.BootNotificationRequest = request;
    void typed;
    return { status: "Accepted", currentTime: "2026-01-01T00:00:00Z", heartbeatInterval: 60 };
  });
  // An extra `interval` passes the types, which check no excess property of a
  // handler's return; the session refuses it at run time (legacy-sessions.test.ts).
  // @ts-expect-error A 1.2 BootNotification is never `Pending`, as one of 1.6 is.
  onCall(csms, "BootNotification", () => ({ status: "Pending", interval: 60 }));
  // @ts-expect-error DataTransfer is not an action of OCPP 1.2.
  void call(station, "DataTransfer", { vendorId: "Example" });
  // @ts-expect-error A 1.2 Reset has no type of 2.x.
  void call(csms, "Reset", { type: "Immediate" });
  // @ts-expect-error No SEND on OCPP 1.2.
  void send(station, "NotifyPeriodicEventStream", {
    id: 0,
    pending: 0,
    basetime: "2026-01-01T00:00:00Z",
    data: [],
  });
}

void legacySessions;
