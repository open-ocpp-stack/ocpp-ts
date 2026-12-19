import type { SoapDialect } from "./dialect.js";
import { services } from "./generated/v15.js";

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === "object") {
    for (const item of Object.values(value)) deepFreeze(item);
    Object.freeze(value);
  }
  return value;
}

/**
 * The OCPP 1.5 SOAP dialect, generated from the pinned 1.5 WSDLs: their
 * namespaces `urn://Ocpp/Cs/2012/06/` and `urn://Ocpp/Cp/2012/06/`, their
 * operations and the element sequences of their types. Frozen.
 * A meter value's `value` is character content with attributes, the field
 * `value` beside them, as the OCPP-J derivation of the same WSDL has it.
 */
export const dialect: SoapDialect<"1.5"> = deepFreeze({ version: "1.5", services });
