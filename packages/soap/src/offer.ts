// The offer of an OCPP-S session (ADR 0020): validated by the WSDL of its
// dialect, never by the OCPP-J schemas.
import { defineBindingOffer } from "@open-ocpp-stack/ocpp-ts/rpc/transport";
import type { BindingOfferOptions } from "@open-ocpp-stack/ocpp-ts/rpc/transport";
import { diagnosticOf, validateSoapPayload } from "./validation.js";
import { dialect } from "./v16.js";

const operationsOf = (requester: "station" | "csms") =>
  Object.keys(dialect.services[requester === "station" ? "csms" : "station"].operations);

export interface SoapOfferOptions {
  /** The DataTransfer registry, applied after the WSDL as on OCPP-J. */
  readonly extensions?: BindingOfferOptions["extensions"];
}

/**
 * Defines the offer of `createSoapCsms` and `createSoapStation`: OCPP 1.6 over
 * SOAP, its payloads checked by `validateSoapPayload` over the 1.6 dialect, in
 * both directions (ADR 0020). It takes no schemas and no compatibility profile.
 *
 * @throws TypeError when the options are not an object, or hold anything but a
 * DataTransfer registry, or what `defineOffer` refuses of them.
 */
export function defineSoapOffer(options: SoapOfferOptions = {}) {
  if (typeof options !== "object" || options === null) {
    throw new TypeError("The options of a SOAP offer must be an object");
  }
  for (const key of Object.keys(options)) {
    if (key !== "extensions") {
      throw new TypeError(`A SOAP offer takes no ${JSON.stringify(key)} option (ADR 0020)`);
    }
  }
  const { extensions } = options;
  return defineBindingOffer({
    version: "1.6",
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
}
