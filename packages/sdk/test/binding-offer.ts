// A binding offer for the tests of the SDK, which cannot import the SOAP package:
// its check is the OCPP-J validator of 1.6, so that a test reads as it did when
// SOAP offers took the JSON schemas (ADR 0020).
import { jsonOnlyActions } from "../src/model/generated/bindings.js";
import { actionCatalog } from "../src/model/index.js";
import { defineBindingOffer } from "../src/rpc/transport.js";
import type { BindingCheck, BindingOfferOptions } from "../src/rpc/transport.js";
import { createValidator } from "../src/validation/index.js";
import { schemas } from "../src/validation/v16.js";

const json = createValidator({ version: "1.6", schemas });

/** The SOAP CALL actions of `version` that `sender` sends. */
export const soapActions = (version: "1.2" | "1.5" | "1.6", sender: "station" | "csms") =>
  Object.entries(actionCatalog[version])
    .filter(
      ([action, routes]) =>
        !(jsonOnlyActions[version] as readonly string[]).includes(action) &&
        (routes.CALL as readonly { sender: string }[]).some((route) => route.sender === sender),
    )
    .map(([action]) => action);
const soapActionsOf = (sender: "station" | "csms") => soapActions("1.6", sender);

/** The 1.6 SOAP CALL actions, by their sender: the exact lists the SPI takes. */
export const allActions16 = {
  station: soapActionsOf("station"),
  csms: soapActionsOf("csms"),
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
  options: Partial<BindingOfferOptions<"1.6">> = {},
) =>
  defineBindingOffer({ version: "1.6", binding: "soap", actions: allActions16, check, ...options });
