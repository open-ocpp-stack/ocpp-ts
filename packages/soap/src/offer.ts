// The offer of an OCPP-S session (ADR 0020): validated by the WSDL of its
// dialect, never by the OCPP-J schemas. One offer, of one version, per SOAP
// endpoint (#55): the version of the offer is the endpoint's.
import { defineBindingOffer } from "@open-ocpp-stack/ocpp-ts/rpc/transport";
import type { Session } from "@open-ocpp-stack/ocpp-ts/rpc";
import type { BindingOfferOptions, SoapOfferOf } from "@open-ocpp-stack/ocpp-ts/rpc/transport";
import type { SoapDialect, SoapVersion } from "./dialect.js";
import { diagnosticOf, validateSoapPayload } from "./validation.js";
import { dialect as dialect12 } from "./v12.js";
import { dialect as dialect15 } from "./v15.js";
import { dialect as dialect16 } from "./v16.js";

const dialects: { readonly [V in SoapVersion]: SoapDialect<V> } = {
  "1.2": dialect12,
  "1.5": dialect15,
  "1.6": dialect16,
};

/** The dialect of each offer `defineSoapOffer` created, and of no other object. */
const offered = new WeakMap<object, SoapDialect>();

/**
 * The SOAP session of `V` in role `R`, spelled per version: what a station or
 * a CSMS of the offer of `V` has, also while `V` is generic (#372).
 */
export type SoapSessionOf<V extends SoapVersion, R extends "station" | "csms"> = V extends "1.2"
  ? Session<"1.2", "soap", R>
  : V extends "1.5"
    ? Session<"1.5", "soap", R>
    : Session<"1.6", "soap", R>;

/**
 * The version of a SOAP offer `F`, a union for a union of offers: what a
 * version resolved to a union, such as `"1.2" | "1.5"`, makes of
 * `defineSoapOffer({ version })`.
 */
export type SoapVersionOf<F> =
  | (F extends SoapOfferOf<"1.2"> ? "1.2" : never)
  | (F extends SoapOfferOf<"1.5"> ? "1.5" : never)
  | (F extends SoapOfferOf<"1.6"> ? "1.6" : never);

export interface SoapOfferOptions<V extends SoapVersion = "1.6"> {
  /** The OCPP version of the offer: `"1.6"` by default. */
  readonly version?: V;
  /** The DataTransfer registry, applied after the WSDL as on OCPP-J. */
  readonly extensions?: BindingOfferOptions<V>["extensions"];
}

/**
 * Defines the offer of `createSoapCsms` and `createSoapStation`: OCPP 1.2, 1.5
 * or 1.6 over SOAP (1.6 by default), its payloads checked by
 * `validateSoapPayload` over the dialect of that version, in both directions
 * (ADR 0020). It takes no schemas and no compatibility profile.
 *
 * @throws TypeError when the options are not an object, the version is not one
 * with a SOAP dialect, the options hold anything but a version and a
 * DataTransfer registry, or what `defineOffer` refuses of them.
 */
export function defineSoapOffer<V extends "1.6" = "1.6">(
  options?: SoapOfferOptions<V>,
): SoapOfferOf<"1.6">;
/**
 * The same, for the version `options` names: required here, so that a type
 * argument naming 1.2 or 1.5 cannot stand for an offer that is 1.6 (#391). A
 * type argument naming 1.6 needs no version, since the default is 1.6.
 */
export function defineSoapOffer<const V extends SoapVersion>(
  options: SoapOfferOptions<V> & { readonly version: V },
): SoapOfferOf<V>;
export function defineSoapOffer<V extends SoapVersion>(
  options: SoapOfferOptions<V> = {},
): SoapOfferOf<V> {
  if (typeof options !== "object" || options === null) {
    throw new TypeError("The options of a SOAP offer must be an object");
  }
  for (const key of Object.keys(options)) {
    if (key !== "extensions" && key !== "version") {
      throw new TypeError(`A SOAP offer takes no ${JSON.stringify(key)} option (ADR 0020)`);
    }
  }
  const { extensions, version = "1.6" as V } = options;
  if (version !== "1.2" && version !== "1.5" && version !== "1.6") {
    throw new TypeError("A SOAP offer is for OCPP 1.2, 1.5 or 1.6");
  }
  const dialect: SoapDialect = dialects[version];
  const operationsOf = (requester: "station" | "csms") =>
    Object.keys(dialect.services[requester === "station" ? "csms" : "station"].operations);
  const offer = defineBindingOffer<V>({
    version,
    binding: "soap",
    actions: { station: operationsOf("station"), csms: operationsOf("csms") },
    check(target, payload) {
      const checked = validateSoapPayload(dialect, target, payload);
      if (checked.ok) return undefined;
      const { error } = checked;
      return error.reason === "unknown-action"
        ? { instancePath: "", keyword: "action", category: "unknown-action" }
        : diagnosticOf(error.constraint, error.path);
    },
    ...(extensions !== undefined && { extensions }),
  });
  offered.set(offer, dialect);
  return offer;
}

/**
 * The dialect of the one offer of a SOAP endpoint's options: the version the
 * endpoint serves. Throws a `TypeError` unless `offers` holds exactly one
 * offer, and `defineSoapOffer` created it.
 */
export function dialectOfOffers(offers: unknown): SoapDialect {
  const [offer, ...more] = Array.isArray(offers) ? (offers as unknown[]) : [];
  const dialect =
    typeof offer === "object" && offer !== null && more.length === 0
      ? offered.get(offer)
      : undefined;
  if (dialect === undefined) {
    throw new TypeError("A SOAP endpoint takes one offer, of defineSoapOffer");
  }
  return dialect;
}
