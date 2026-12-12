import type { SoapDialect } from "./dialect.js";
import { services } from "./generated/v16.js";

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === "object") {
    for (const item of Object.values(value)) deepFreeze(item);
    Object.freeze(value);
  }
  return value;
}

/**
 * The OCPP 1.6 SOAP dialect, generated from the pinned 1.6 WSDLs: their
 * namespaces `urn://Ocpp/Cs/2015/10/` and `urn://Ocpp/Cp/2015/10/`, their
 * operations and the element sequences of their types. Frozen.
 */
export const dialect: SoapDialect<"1.6"> = deepFreeze({ version: "1.6", services });
