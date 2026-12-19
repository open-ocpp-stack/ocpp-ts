// Type-only entry point: OCPP payload types generated from the schemas this
// project derives from the OCPP 1.2 WSDLs, except for the `connectorId` of
// RemoteStartTransaction, which comes from the 1.2 specification (ADR 0008).
export type * from "./generated/v12.js";
// The messages of OCPP-S 1.2 where the WSDL differs from the derived OCPP-J (ADR 0020).
export type * as soap from "./generated/v12-soap.js";
