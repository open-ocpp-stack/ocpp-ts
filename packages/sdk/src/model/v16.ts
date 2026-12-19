// Type-only entry point: OCPP payload types generated from the vendored schemas.
export type * from "./generated/v16.js";
// The messages of OCPP-S 1.6 where the WSDL differs from OCPP-J (ADR 0020).
export type * as soap from "./generated/v16-soap.js";
