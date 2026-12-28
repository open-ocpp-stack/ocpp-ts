// Endpoints and their offers: what each side brings to a negotiation.
import { deepFreeze } from "../model/deep-freeze.js";
import { actionCatalog } from "../model/index.js";
import type { Binding, JsonProfile, Result, Role, Version } from "../model/index.js";
import { jsonOnlyActions } from "../model/generated/bindings.js";
import { STRUCTURAL_CHECK, expect, withPropertyLookup } from "../validation/extensions.js";
import type { BindingCheck, ValidationExtensions } from "../validation/extensions.js";
import type { DivergentVersion } from "../validation/divergences.js";
import { createValidator } from "../validation/index.js";
import type {
  ActionDescriptor,
  SpecificationDivergenceLevel,
  ValidatorOptions,
  VersionSchemas,
} from "../validation/index.js";
import { isObject } from "../wire/frames.js";
import type { OfferInternals, VendorActions } from "./actions.js";
import { checkCompatibility, compileCompatibility, createCompatibility } from "./compatibility.js";
import type { CheckedCompatibility, CompatibilityOptions } from "./compatibility.js";
import { createEndpointEvents } from "./endpoint-events.js";
import type { EndpointEvents } from "./endpoint-events.js";
import type { CapturedContent } from "./events.js";
import type { CallHistory } from "./engine.js";
import { limitsOf, middlewareOf } from "./handlers.js";
import type { Observation } from "./observation.js";
import type { HandlerLimits, Middleware } from "./handlers.js";
import { createHistory } from "./history.js";
import { createOrphans } from "./orphans.js";
import type { Orphans } from "./orphans.js";
import { resolveDeadlines, resolveLimits } from "./outbound.js";
import type { Deadlines, QueueLimits, ResolvedDeadlines } from "./outbound.js";
import { systemClock, systemScheduler, uuidIds } from "./ports.js";
import type { Clock, IdGenerator, Scheduler } from "./ports.js";
import type { SessionWith } from "./session.js";

type OfferVersion = JsonProfile["version"];

/**
 * What an {@link Offer} is, named so that declarations can spell an inferred
 * offer. A type only: it has no value, and no object but those of
 * {@link defineOffer} has its type.
 */
export declare class OfferBrand<V extends OfferVersion, B extends Binding, Vendor> {
  readonly version: V;
  readonly binding: B;
  // Not `private`: declarations drop the type of a private member, and the brand with it.
  protected readonly brand: (vendor: Vendor) => void;
}

/**
 * A profile that an endpoint offers, with its schemas and registries. Only
 * {@link defineOffer} creates one. `X` are the vendor actions of the registries,
 * forgotten and never gained, as in a session.
 */
/** The bindings an offer of `V` may have: SOAP on 1.2, 1.5 and 1.6 (ADR 0019, #55). */
export type OfferBinding<V extends OfferVersion> = V extends SoapVersion ? Binding : "json";

export type Offer<
  V extends OfferVersion,
  B extends OfferBinding<V> = "json",
  X extends ActionDescriptor = never,
> = V extends OfferVersion ? OfferBrand<V, B, VendorActions<V, X>> : never;

/** At least one JSON offer, whatever its vendor actions. */
export type Offers = readonly [Offer<OfferVersion>, ...Offer<OfferVersion>[]];

/**
 * The offers of a SOAP endpoint: one offer, of OCPP 1.2, 1.5 or 1.6. A SOAP
 * endpoint serves one version (#55): its URL names no version, its WSDL
 * namespace does. Its transport is the SOAP package's.
 */
export type SoapOffers =
  | readonly [Offer<"1.2", "soap">]
  | readonly [Offer<"1.5", "soap">]
  | readonly [Offer<"1.6", "soap">];

/**
 * What an {@link Endpoint} is, named so that declarations can spell an inferred
 * endpoint. A type only: it has no value, and no object but those of
 * {@link createStation} and {@link createCsms} has its type.
 */
export declare class EndpointBrand<R extends Role, O> {
  readonly role: R;
  // Not `private`: declarations drop the type of a private member, and the brand with it.
  protected readonly brand: O;
}

/**
 * A station or a CSMS with its offers, before any negotiation. Only
 * {@link createStation} and {@link createCsms} create one.
 */
export type Endpoint<R extends Role, O extends Offers | SoapOffers> = R extends Role
  ? EndpointBrand<R, O>
  : never;

type OfferSession<R extends Role, O> =
  O extends OfferBrand<infer V, infer B, infer Vendor> ? SessionWith<V, B, R, Vendor> : never;

/** The sessions that endpoint `E` can have: one per offer. */
export type SessionOf<E extends Endpoint<Role, Offers | SoapOffers>> =
  E extends EndpointBrand<infer R, infer O extends Offers | SoapOffers>
    ? OfferSession<R, O[number]>
    : never;

/** Why a negotiation gave no session. */
export interface NegotiationFailure {
  readonly kind: "no-common-offer";
  /** The versions the station offers, in its order of preference. */
  readonly station: readonly Version[];
  /** The versions the CSMS offers, in its order of preference. */
  readonly csms: readonly Version[];
}

interface OfferOptions<V extends OfferVersion, X extends ActionDescriptor> {
  /** OCPP 1.2 and 1.5 are on the JSON binding this project derives (ADR 0008). */
  readonly version: V;
  /**
   * JSON only: the offer of a SOAP session is `defineSoapOffer`'s, of the SOAP
   * package (ADR 0020).
   */
  readonly binding: "json";
  /** Schema set of the same version. */
  readonly schemas: VersionSchemas<NoInfer<V>>;
  /**
   * Extension registries, copied and frozen when the offer is defined:
   * validation and authorization use that copy.
   */
  readonly extensions?: ValidatorOptions<V, X>["extensions"];
  /**
   * OCPP 1.2 and 1.5 only: what the validator of the offer does with a payload
   * that breaks a specification divergence rule, as `createValidator` says.
   * Default `"warn"`, whose warnings a session drops.
   */
  readonly specificationDivergences?: [V] extends [DivergentVersion]
    ? SpecificationDivergenceLevel
    : never;
  /**
   * The deviations of the peer to accept. Read once, and copied. Nothing the peer
   * says of itself selects a profile. A rule for what the endpoint never receives
   * never runs.
   */
  readonly compatibility?: CompatibilityOptions;
  /**
   * Gets what the peer sent with an event of the sessions of this offer, which
   * the events leave out, right after its event. Default: nothing is captured.
   * It must not throw: what it throws or rejects is ignored.
   */
  readonly capture?: (content: CapturedContent) => void;
}

interface EndpointOptions<O extends Offers | SoapOffers> {
  /** In order of preference, each version once. */
  readonly offers: O;
  /** Default: the clock of the runtime. */
  readonly clock?: Clock;
  /** Default: the timers of the runtime. */
  readonly scheduler?: Scheduler;
  /**
   * Gives the ids of the messages the endpoint sends, over all its connections.
   * It must not repeat one, as {@link IdGenerator} says. Default: random UUIDs.
   */
  readonly ids?: IdGenerator;
  /** What may wait on each connection. Read once, as `deadlines`. */
  readonly limits?: Partial<QueueLimits>;
  /**
   * Of the CALLs, unless one has its own. `writeMs` also bounds the SENDs and the
   * replies, from their submission.
   */
  readonly deadlines?: Deadlines;
  /** Run around the handlers, the first one outermost. Copied. Default: none. */
  readonly middleware?: readonly Middleware[];
  /** Copied. */
  readonly handlers?: HandlerLimits;
  /**
   * Tells every message that a connection carries as a `message-observed` event:
   * with its metadata and the verdict of the session, or with its whole text too.
   * `"raw"` puts payloads in events, personal data included. Default: no such event.
   */
  readonly observation?: "metadata" | "raw";
}

/** What an endpoint holds. */
export interface EndpointInternals {
  /** The binding of all its offers. */
  readonly binding: Binding;
  readonly offers: readonly OfferInternals[];
  readonly clock: Clock;
  readonly scheduler: Scheduler;
  readonly ids: IdGenerator;
  readonly limits: QueueLimits;
  readonly deadlines: ResolvedDeadlines;
  readonly middleware: readonly Middleware[];
  readonly handlers: ReturnType<typeof limitsOf>;
  readonly observation: Observation | undefined;
  /**
   * The ids that the endpoint gave on its connections of one station identity,
   * successive or overlapping, for a new connection: `release` tells, once, that
   * it has ended. A history is kept while one of its connections lasts, then until
   * {@link RETAINED_IDENTITIES} identities more recently disconnected push it out.
   */
  readonly historyOf: (identity: string) => {
    readonly history: CallHistory;
    readonly release: () => void;
  };
  /** The handlers that outlived the connections of one station identity. */
  readonly orphansOf: (identity: string) => Orphans;
  /** Its events, and the ids of its connections. */
  readonly events: EndpointEvents;
}

/** How many disconnected station identities an endpoint keeps the history of. */
const RETAINED_IDENTITIES = 1024;

function createHistories(): EndpointInternals["historyOf"] {
  const histories = new Map<string, CallHistory>();
  // How many connections each connected identity has.
  const connections = new Map<string, { count: number }>();
  // From the oldest to the newest disconnection.
  const disconnected = new Set<string>();
  return (identity) => {
    const history: CallHistory = histories.get(identity) ?? createHistory();
    histories.set(identity, history);
    disconnected.delete(identity);
    const connected = connections.get(identity) ?? { count: 0 };
    connected.count += 1;
    connections.set(identity, connected);
    const release = () => {
      connected.count -= 1;
      if (connected.count > 0) return;
      connections.delete(identity);
      disconnected.add(identity);
      for (const oldest of disconnected) {
        if (disconnected.size <= RETAINED_IDENTITIES) break;
        disconnected.delete(oldest);
        histories.delete(oldest);
      }
    };
    return { history, release };
  };
}

// OCPP 1.2 and 1.5 are on the JSON binding this project derives (ADR 0008).
const offerVersions: readonly unknown[] = [
  "1.2",
  "1.5",
  "1.6",
  "2.0.1",
  "2.1",
] satisfies OfferVersion[];

/** Whether an offer can be of `version`. */
export const isOfferVersion = (version: unknown): version is OfferVersion =>
  offerVersions.includes(version);

const offers = new WeakMap<object, OfferInternals>();
const endpoints: Readonly<Record<Role, WeakMap<object, EndpointInternals>>> = {
  station: new WeakMap(),
  csms: new WeakMap(),
};

type Registries = OfferInternals["extensions"];

/** A deeply frozen copy of the registries, each read once. */
function snapshot(extensions: unknown): Registries {
  expect(extensions === undefined || isObject(extensions), "The extensions must be an object");
  const registries = ["actions", "dataTransfer", "customData"]
    .map(
      (key) => [key, (extensions as Readonly<Record<string, unknown>> | undefined)?.[key]] as const,
    )
    .filter(([, registry]) => registry !== undefined);
  try {
    return deepFreeze(structuredClone(Object.fromEntries(registries))) as Registries;
  } catch (cause) {
    throw new TypeError("The extensions must be plain JSON data", { cause });
  }
}

/**
 * Defines a profile that endpoints can offer, and creates its validator.
 *
 * @throws TypeError when OCPP `version` has no session, the binding is not
 * `json` (a SOAP offer is `defineSoapOffer`'s, ADR 0020), the schemas are malformed or of another version, the extensions or
 * `specificationDivergences` are refused by `createValidator` (a level on a
 * version other than 1.2 and 1.5 included), or, in any mode, the compatibility
 * is malformed: its mode, its list, a profile that `defineCompatibilityProfile`
 * would refuse or that does not list `version`, two profiles with the same id, or
 * more than 256 rules in all.
 */
export function defineOffer<const V extends OfferVersion, X extends ActionDescriptor = never>(
  options: OfferOptions<V, X>,
): Offer<V, "json", X> {
  const {
    version,
    binding,
    schemas,
    specificationDivergences,
    compatibility: given,
    capture,
  } = options;
  expect(
    capture === undefined || typeof capture === "function",
    "The capture of an offer must be a function",
  );
  expect(isOfferVersion(version), "An offer is for OCPP 1.2, 1.5, 1.6, 2.0.1 or 2.1");
  expect(
    (binding as string) !== "soap",
    "defineOffer is for the JSON binding: a SOAP offer is defineSoapOffer's, of @open-ocpp-stack/ocpp-ts-soap",
  );
  expect(binding === "json", "An offer is for the JSON binding");
  expect(
    isObject(schemas) && [schemas.request, schemas.response, schemas.send].every(isObject),
    `Expected the OCPP ${version} schemas`,
  );
  const extensions = snapshot(options.extensions);
  const [validatorOptions, propertyOf] = withPropertyLookup({
    version,
    schemas,
    extensions,
    specificationDivergences,
  });
  const validator = createValidator<OfferVersion>(
    validatorOptions as unknown as ValidatorOptions<OfferVersion, never>,
  );
  const compatibility = given === undefined ? undefined : createCompatibility(given, version);
  const offer = Object.freeze({ version, binding });
  offers.set(offer, {
    version,
    binding,
    validator,
    propertyOf,
    extensions,
    ...(compatibility && { compatibility }),
    ...(capture && { capture }),
  });
  return offer as unknown as Offer<V, "json", X>;
}

/** The CALL actions of the SOAP binding of `version` that `sender` sends. */
function soapActionsOf(version: SoapVersion, sender: Role): readonly string[] {
  const jsonOnly: readonly string[] = jsonOnlyActions[version];
  return Object.entries(actionCatalog[version])
    .filter(
      ([action, routes]) =>
        !jsonOnly.includes(action) && routes.CALL.some((route) => route.sender === sender),
    )
    .map(([action]) => action);
}

/** The versions that have a SOAP binding. */
export type SoapVersion = "1.2" | "1.5" | "1.6";

/** The SOAP offer of `V`, spelled per version: a generic `Offer<V, "soap">` does not resolve its binding. */
export type SoapOfferOf<V extends SoapVersion> = V extends "1.2"
  ? Offer<"1.2", "soap">
  : V extends "1.5"
    ? Offer<"1.5", "soap">
    : Offer<"1.6", "soap">;

/** What {@link defineBindingOffer} takes: a binding check instead of schemas. */
export interface BindingOfferOptions<V extends SoapVersion = SoapVersion> {
  readonly version: V;
  readonly binding: "soap";
  /**
   * The structural check of the binding (ADR 0020), which takes the place of the
   * JSON schemas: never a fallback to them. It must not throw.
   */
  readonly check: BindingCheck;
  /**
   * The CALL actions the binding carries, by the role that sends them: exactly
   * those the SOAP catalog of the version authorizes, each once, so that an authorized
   * action never meets a check without its message and a list that drifts from
   * the catalog is refused rather than read as more than the engine carries.
   */
  readonly actions: Readonly<Record<Role, readonly string[]>>;
  /**
   * The DataTransfer registry, applied after the check as on OCPP-J. OCPP-S has
   * no vendor action: an `actions` registry is refused.
   */
  readonly extensions?: Pick<ValidationExtensions<V, never>, "dataTransfer">;
}

/**
 * Defines the offer of a binding that has no JSON schemas, for a transport of
 * this project: the SOAP package's `defineSoapOffer` (ADR 0020). Part of the
 * transport SPI, not of the application API. No compatibility profile applies
 * to it: the profiles read the diagnostics of the JSON schemas.
 *
 * @throws TypeError when the version is not 1.2, 1.5 or 1.6, the binding not `soap`, the
 * check not a function, a `compatibility`, a `capture` or `schemas` is given,
 * the actions of a role are not exactly those the version's SOAP catalog authorizes,
 * each once, or the extensions hold anything but a DataTransfer registry, or one
 * that `createValidator` refuses.
 */
export function defineBindingOffer<const V extends SoapVersion>(
  options: BindingOfferOptions<V>,
): SoapOfferOf<V> {
  expect(isObject(options), "The options of a binding offer must be an object");
  const { version, binding, check } = options;
  expect(
    (version === "1.2" || version === "1.5" || version === "1.6") && binding === "soap",
    "A binding offer is for SOAP on OCPP 1.2, 1.5 or 1.6",
  );
  expect(typeof check === "function", "The check of a binding offer must be a function");
  // What a capture gets comes from a compatibility rule or a 2.1 CALLRESULTERROR,
  // which a 1.6 binding offer never has: an option that gets nothing is refused.
  for (const key of ["compatibility", "capture", "schemas", "specificationDivergences"]) {
    expect(
      (options as unknown as Record<string, unknown>)[key] === undefined,
      `A binding offer takes no ${key} (ADR 0020)`,
    );
  }
  const { actions } = options;
  expect(isObject(actions), "The actions of a binding offer must be an object");
  for (const sender of roles as readonly Role[]) {
    const listed: unknown = (actions as Readonly<Record<string, unknown>>)[sender];
    expect(Array.isArray(listed), `The actions of a binding offer list the ${sender}'s`);
    const authorized = soapActionsOf(version, sender);
    const seen = new Set<unknown>();
    for (const action of listed as readonly unknown[]) {
      expect(
        typeof action === "string" && authorized.includes(action),
        `The ${version} SOAP binding has no ${String(action)} CALL of the ${sender}`,
      );
      expect(!seen.has(action), `The actions of the ${sender} list ${action} twice`);
      seen.add(action);
    }
    const missing = authorized.find((action) => !seen.has(action));
    expect(
      missing === undefined,
      `The binding carries no ${String(missing)} CALL of the ${sender}`,
    );
  }
  const extensions = snapshot(options.extensions);
  expect(
    Object.keys(extensions).every((key) => key === "dataTransfer"),
    "A binding offer takes a DataTransfer registry only",
  );
  const validator = createValidator<"1.6">({
    version,
    // The check takes the place of every schema (ADR 0020).
    schemas: { version, request: {}, response: {}, send: {} } as unknown as VersionSchemas<"1.6">,
    extensions,
    [STRUCTURAL_CHECK]: check,
  } as unknown as ValidatorOptions<"1.6", never>);
  const offer = Object.freeze({ version, binding });
  offers.set(offer, {
    version,
    binding,
    validator: validator as unknown as OfferInternals["validator"],
    // A binding check names no property: no rule reads it.
    propertyOf: () => undefined,
    extensions,
  });
  return offer as unknown as SoapOfferOf<V>;
}

/** What `offer` holds. Throws a `TypeError` unless `defineOffer` created it. */
export function offerInternals<V extends OfferVersion>(
  offer: OfferBrand<V, "json", never>,
): OfferInternals<V> {
  const internals = offers.get(offer);
  expect(internals !== undefined, "Expected an offer that defineOffer created");
  return internals as unknown as OfferInternals<V>;
}

const roles: readonly string[] = ["station", "csms"] satisfies Role[];

/**
 * Reads the compatibility of a connection once and checks it, by side, before
 * anything else is done: all but the version, which negotiation gives.
 *
 * @throws TypeError when it is neither undefined nor an object, has a property
 * that is not a side, or the options of a side are malformed as
 * {@link defineOffer} refuses them.
 */
export function checkConnectionCompatibility(
  given: unknown,
): Readonly<Partial<Record<Role, CheckedCompatibility>>> {
  if (given === undefined) return {};
  expect(isObject(given), "The compatibility of a connection must be an object");
  for (const key of Object.keys(given as object)) {
    expect(
      roles.includes(key),
      `The compatibility of a connection has an unknown property ${JSON.stringify(key)}`,
    );
  }
  const checked: Partial<Record<Role, CheckedCompatibility>> = {};
  for (const role of ["station", "csms"] as const) {
    const options: unknown = (given as Partial<Record<Role, unknown>>)[role];
    if (options !== undefined) {
      checked[role] = checkCompatibility(options, `the ${role} of a connection`);
    }
  }
  return checked;
}

/**
 * The offer that one side of a connection uses: `offer`, whose compatibility
 * `checked` replaces when it is given, mode included, with the same defaults.
 * The validator, the registries and the capture stay those of the offer.
 *
 * @throws TypeError when a profile of `checked` does not list the version of
 * the offer.
 */
export function offerOfConnection(
  offer: OfferInternals,
  checked: CheckedCompatibility | undefined,
): OfferInternals {
  if (checked === undefined) return offer;
  const compatibility = compileCompatibility(checked, offer.version);
  // All but the compatibility of the offer, whatever it holds.
  const { compatibility: _replaced, ...kept } = offer;
  return { ...kept, ...(compatibility && { compatibility }) };
}

const ports = { ids: ["next"], clock: ["now", "date"], scheduler: ["schedule"] } as const;

function createEndpoint<R extends Role, O extends Offers | SoapOffers>(
  role: R,
  options: EndpointOptions<O>,
  binding: Binding = "json",
): Endpoint<R, O> {
  const {
    offers: offered,
    ids = uuidIds,
    clock = systemClock,
    scheduler = systemScheduler,
    limits,
    deadlines,
    middleware,
    handlers,
    observation,
  } = options;
  expect(Array.isArray(offered), "The offers of an endpoint must be a list");
  const internals = Array.from(offered, offerInternals);
  expect(internals.length > 0, "An endpoint has at least one offer");
  expect(
    new Set(internals.map(({ version }) => version)).size === internals.length,
    "An endpoint offers each version once",
  );
  expect(
    internals.every((offer) => offer.binding === binding),
    binding === "json" ? "An endpoint offers JSON" : "A SOAP endpoint offers SOAP",
  );
  const given = { ids, clock, scheduler };
  for (const name of ["ids", "clock", "scheduler"] as const) {
    const port: unknown = given[name];
    expect(
      typeof port === "object" &&
        port !== null &&
        ports[name].every((method) => typeof Reflect.get(port, method) === "function"),
      `The ${name} of an endpoint must have ${ports[name].join(" and ")}`,
    );
  }
  expect(
    observation === undefined || observation === "metadata" || observation === "raw",
    'The observation of an endpoint must be "metadata" or "raw"',
  );
  const handling = { middleware: middlewareOf(middleware), handlers: limitsOf(handlers) };
  const orphansOf = createOrphans(handling.handlers);
  const endpoint = Object.freeze({ role });
  endpoints[role].set(endpoint, {
    binding,
    offers: Object.freeze(internals),
    ...given,
    ...handling,
    observation,
    limits: resolveLimits(limits),
    deadlines: resolveDeadlines(deadlines),
    historyOf: createHistories(),
    orphansOf,
    events: createEndpointEvents(clock, ids),
  });
  return endpoint as unknown as Endpoint<R, O>;
}

/**
 * Creates an endpoint of SOAP offers, for the SOAP package (ADR 0019): with the
 * options and the errors of {@link createStation} and {@link createCsms}. Part of
 * the transport SPI, not of the application API.
 */
export function createSoapEndpoint<const R extends Role, const O extends SoapOffers>(
  role: R,
  options: EndpointOptions<O>,
): Endpoint<R, O> {
  expect(role === "station" || role === "csms", "An endpoint is a station or a CSMS");
  return createEndpoint(role, options, "soap");
}

/**
 * Creates a station from its offers.
 *
 * @throws TypeError when there is no offer, an offer was not created by
 * {@link defineOffer}, a version is offered twice, or a port, the limits, the
 * deadlines, the middleware or the limits of the handlers are malformed.
 * RangeError when a limit is not a safe integer from 0, or a deadline is not a
 * number from 0, or null.
 */
export function createStation<const O extends Offers>(
  options: EndpointOptions<O>,
): Endpoint<"station", O> {
  return createEndpoint("station", options);
}

/**
 * Creates a CSMS from its offers.
 *
 * @throws TypeError when there is no offer, an offer was not created by
 * {@link defineOffer}, a version is offered twice, or a port, the limits, the
 * deadlines, the middleware or the limits of the handlers are malformed.
 * RangeError when a limit is not a safe integer from 0, or a deadline is not a
 * number from 0, or null.
 */
export function createCsms<const O extends Offers>(
  options: EndpointOptions<O>,
): Endpoint<"csms", O> {
  return createEndpoint("csms", options);
}

/**
 * What `endpoint` holds. Throws a `TypeError` unless it was created with `role`,
 * and offers `binding`: a transport carries one binding.
 */
export function endpointInternals(
  endpoint: object,
  role: Role,
  binding: Binding = "json",
): EndpointInternals {
  const internals = endpoints[role].get(endpoint);
  expect(
    internals !== undefined,
    `Expected an endpoint that ${role === "station" ? "createStation" : "createCsms"} created`,
  );
  expect(
    internals.binding === binding,
    `Expected an endpoint of ${binding === "json" ? "JSON" : "SOAP"} offers`,
  );
  return internals;
}

/** The events of `value` when it is an endpoint, of either role. */
export function endpointEventsOf(value: unknown): EndpointEvents | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  return (endpoints.station.get(value) ?? endpoints.csms.get(value))?.events;
}

/**
 * The first offer of the station whose version the CSMS offers too, with that
 * offer of the CSMS: the order of the station decides. Undefined when there is none.
 */
export function firstCommonOffer<
  S extends { readonly version: Version },
  C extends { readonly version: Version },
>(
  station: readonly S[],
  csms: readonly C[],
): { readonly station: S; readonly csms: C } | undefined {
  for (const offer of station) {
    const peer = csms.find(({ version }) => version === offer.version);
    if (peer) return { station: offer, csms: peer };
  }
  return undefined;
}

/** The first offer of the station whose version the CSMS offers too; all are JSON. */
export function negotiate<
  S extends { readonly version: Version },
  C extends { readonly version: Version },
>(
  station: { readonly offers: readonly S[] },
  csms: { readonly offers: readonly C[] },
): Result<{ readonly station: S; readonly csms: C }, NegotiationFailure> {
  const common = firstCommonOffer(station.offers, csms.offers);
  if (common) return { ok: true, value: common };
  const versions = (offers: readonly (S | C)[]): readonly Version[] =>
    Object.freeze(offers.map(({ version }) => version));
  return {
    ok: false,
    error: {
      kind: "no-common-offer",
      station: versions(station.offers),
      csms: versions(csms.offers),
    },
  };
}
