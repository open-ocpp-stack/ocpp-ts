// The names that let a consumer emit declarations for inferred offers,
// endpoints, sessions and events. Positive and negative type tests.
import { connectMemory, createCsms, createStation, defineOffer } from "../src/index.js";
import type {
  EndpointBrand,
  EndpointEvent,
  EventBase,
  Offer,
  OfferBrand,
  Offers,
  SessionEvent,
  SessionBrand,
} from "../src/index.js";
import * as sdk from "../src/index.js";
import type { MemorySessions } from "../src/transports/memory.js";
import { schemas } from "../src/validation/v16.js";

type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
type Expect<T extends true> = T;

const offer = defineOffer({ version: "1.6", binding: "json", schemas });
const station = createStation({ offers: [offer] });
const csms = createCsms({ offers: [offer] });
const connected = connectMemory(station, csms);
if (!connected.ok) throw new Error("No session");

export type OfferNamed = Expect<Equal<typeof offer, OfferBrand<"1.6", "json", never>>>;
export type OfferAlias = Expect<Equal<Offer<"1.6">, OfferBrand<"1.6", "json", never>>>;
export type StationNamed = Expect<
  Equal<typeof station, EndpointBrand<"station", readonly [Offer<"1.6">]>>
>;
export type SessionsNamed = Expect<
  Equal<typeof connected.value, MemorySessions<typeof station, typeof csms>>
>;
export type EventHasBase = Expect<SessionEvent extends EventBase ? true : false>;
export type EndpointEventHasBase = Expect<EndpointEvent extends EventBase ? true : false>;

export const offers: Offers = [offer];
export const sessionBrand: SessionBrand<never> = connected.value.station;
export const base: EventBase = { sequence: 1, at: "1970-01-01T00:00:00.000Z" };

// @ts-expect-error an offer only comes from defineOffer
export const forgedOffer: OfferBrand<"1.6", "json", never> = { version: "1.6", binding: "json" };
// @ts-expect-error an endpoint only comes from createStation or createCsms
export const forgedStation: EndpointBrand<"station", readonly [Offer<"1.6">]> = {
  role: "station",
};
// @ts-expect-error a CSMS is not a station
export const wrongRole: EndpointBrand<"station", readonly [Offer<"1.6">]> = csms;
// @ts-expect-error at least one offer
export const noOffer: Offers = [];
// @ts-expect-error an event has a time
export const noTime: EventBase = { sequence: 1 };
// @ts-expect-error a session is not any object
export const forgedSession: SessionBrand<never> = {};
// The brand types have no value: the entry point exports none under their names.
// @ts-expect-error an offer brand is a type, with no value to test against
export const offerTested = offer instanceof sdk.OfferBrand;
// @ts-expect-error an endpoint brand is a type, with no constructor
export const builtStation = new sdk.EndpointBrand();
// @ts-expect-error a session brand is a type, not a value
export const sessionValue = sdk.SessionBrand;
// What the session gives its endpoint, and keeps of a frame, is internal: no entry point,
// as `package-entries.test.ts` checks of the values, gives the names.
// @ts-expect-error EventSink is internal
export type RootSink = import("../src/index.js").EventSink;
// @ts-expect-error EventSink is internal
export type RpcSink = import("../src/rpc/index.js").EventSink;
// @ts-expect-error EventSink is internal
export type TestingSink = import("../src/rpc/testing.js").EventSink;
// @ts-expect-error EventSink is internal
export type TransportSink = import("../src/rpc/transport.js").EventSink;
// @ts-expect-error encodeElements is internal
export const rootElements = sdk.encodeElements;
// @ts-expect-error encodeElements is internal
export type WireElements = typeof import("../src/wire/index.js").encodeElements;
// The brand types were named after an identity, which in OCPP is the station's.
// @ts-expect-error OfferIdentity is now OfferBrand
export type OldOffer = import("../src/rpc/index.js").OfferIdentity<"1.6", "json", never>;
// @ts-expect-error EndpointIdentity is now EndpointBrand
export type OldEndpoint = import("../src/rpc/index.js").EndpointIdentity<"station", Offers>;
// @ts-expect-error SessionIdentity is now SessionBrand
export type OldSession = import("../src/rpc/index.js").SessionIdentity<never>;
