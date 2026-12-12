import type { Role } from "@open-ocpp-stack/ocpp-ts/model";

/** The OCPP versions that have a SOAP dialect in this package. */
export type SoapVersion = "1.6";

/** The XSD types a payload element may have, its simple types reduced to their base. */
export type SoapPrimitive = "string" | "integer" | "decimal" | "boolean" | "dateTime";

/** One element of a complex type's sequence, in the order of the WSDL. */
export interface SoapField {
  readonly name: string;
  /** A primitive, or the name of a complex type of the same service. */
  readonly type: string;
  /** `minOccurs="0"`. */
  readonly optional?: true;
  /** `maxOccurs="unbounded"`: a JSON array. */
  readonly list?: true;
}

/** The body element of a request or a response, and its WS-Addressing action. */
export interface SoapMessageShape {
  readonly element: string;
  readonly type: string;
  readonly action: string;
}

/** One SOAP service of a version: the one a CSMS exposes, or a station's. */
export interface SoapService {
  readonly namespace: string;
  readonly operations: { readonly [action: string]: SoapOperationShape };
  readonly types: { readonly [type: string]: readonly SoapField[] };
}

export interface SoapOperationShape {
  readonly request: SoapMessageShape;
  readonly response: SoapMessageShape;
}

/**
 * What varies between the OCPP SOAP versions: the services and their operations.
 * The SOAP 1.2 envelope, WS-Addressing and the Fault are shared. `services.csms`
 * is the service a CSMS exposes and a station calls (CentralSystemService);
 * `services.station` the one a station exposes, the CSMS's callbacks
 * (ChargePointService).
 */
export interface SoapDialect<V extends SoapVersion = SoapVersion> {
  readonly version: V;
  readonly services: { readonly [R in Role]: SoapService };
}
