// A binding offer for the tests of the SDK, which cannot import the SOAP package:
// its check is the OCPP-J validator of 1.6, so that a test reads as it did when
// SOAP offers took the JSON schemas (ADR 0020).
import { actionCatalog } from "../src/model/index.js";
import { defineBindingOffer } from "../src/rpc/transport.js";
import type { BindingCheck, BindingOfferOptions } from "../src/rpc/transport.js";
import { createValidator } from "../src/validation/index.js";
import { schemas } from "../src/validation/v16.js";

const json = createValidator({ version: "1.6", schemas });

/** Every 1.6 CALL action, by its sender: more than SOAP carries, which the SPI allows. */
export const allActions16 = {
  station: Object.keys(actionCatalog["1.6"]),
  csms: Object.keys(actionCatalog["1.6"]),
} as const;

/** The OCPP-J verdict as a binding check: refused at its first diagnostic. */
export const jsonCheck: BindingCheck = ({ action, kind }, payload) => {
  const checked = json.validate(action, kind, payload);
  if (checked.ok) return undefined;
  const { instancePath, keyword, category } = checked.error.diagnostics[0]!;
  return { instancePath, keyword, category: category === "limit" ? "structure" : category };
};

/** A SOAP offer of 1.6 whose check is `check`, the OCPP-J verdict by default. */
export const bindingOffer16 = (
  check: BindingCheck = jsonCheck,
  options: Partial<BindingOfferOptions> = {},
) =>
  defineBindingOffer({ version: "1.6", binding: "soap", actions: allActions16, check, ...options });
