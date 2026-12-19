import type { SoapDialect } from "./dialect.js";
import { services } from "./generated/v12.js";

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === "object") {
    for (const item of Object.values(value)) deepFreeze(item);
    Object.freeze(value);
  }
  return value;
}

/**
 * The OCPP 1.2 SOAP dialect, generated from the pinned 1.2 WSDLs: their
 * namespaces `urn://Ocpp/Cs/2010/08/` and `urn://Ocpp/Cp/2010/08/`, their
 * operations and the element sequences of their types. Frozen.
 * The 1.2 WSDLs declare no action on a response: each one is the default
 * action of the WS-Addressing WSDL binding, as Apache CXF computes it.
 */
export const dialect: SoapDialect<"1.2"> = deepFreeze({ version: "1.2", services });
