import type { Role } from "@open-ocpp-stack/ocpp-ts/model";

/** The OCPP versions that have a SOAP dialect in this package. */
export type SoapVersion = "1.2" | "1.5" | "1.6";

/** The XSD types a payload element may have, its simple types reduced to their base. */
export type SoapPrimitive = "string" | "anyURI" | "integer" | "decimal" | "boolean" | "dateTime";

/**
 * One element of a complex type's sequence, in the order of the WSDL. An element
 * of a simple type has its base as `type`, and the facets the simple type
 * restricts it with: the only ones the 1.6 WSDLs use.
 */
export interface SoapField {
  readonly name: string;
  /** A primitive, or the name of a complex type of the same service. */
  readonly type: string;
  /** `minOccurs="0"`. */
  readonly optional?: true;
  /** `maxOccurs="unbounded"`: a JSON array. */
  readonly list?: true;
  /** `xs:maxLength` of a string, in characters (XML Schema Part 2 §4.3.3). */
  readonly maxLength?: number;
  /** `xs:enumeration` of a string: the values it may take, in the order of the WSDL. */
  readonly enumeration?: readonly string[];
  /** `xs:fractionDigits` of a decimal (XML Schema Part 2 §4.3.12). */
  readonly fractionDigits?: number;
  /**
   * The character content of a type declared as `xs:simpleContent`, an
   * extension of `xs:string`: its field `value`, as the OCPP-J derivation of the
   * same WSDL names it. The type's other fields are then its attributes.
   */
  readonly text?: true;
  /** An unqualified XML attribute of a `xs:simpleContent` type, of a primitive type. */
  readonly attribute?: true;
}

/** The body element of a request or a response, and its WS-Addressing action. */
export interface SoapMessageShape {
  readonly element: string;
  readonly type: string;
  /** The action a message is written with. */
  readonly action: string;
  /**
   * Further actions this message is read with, besides `action`: only on a
   * response whose WSDL declares no action, the default action other stacks
   * derive for this operation of this service (an OCPP 1.2 response).
   */
  readonly alternateActions?: readonly string[];
}

/** One SOAP service of a version: the one a CSMS exposes, or a station's. */
export interface SoapService {
  readonly namespace: string;
  /** The WSDL port type, which WS-Addressing default actions are named after. */
  readonly portType: string;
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
