// Type-only entry point: OCPP payload types generated from the schemas this
// project derives from the OCPP 1.5 WSDLs.
export type * from "./generated/v15.js";
// The messages of OCPP-S 1.5 where the WSDL differs from the derived OCPP-J (ADR 0020).
export type * as soap from "./generated/v15-soap.js";
