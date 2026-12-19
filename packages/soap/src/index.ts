// OCPP-S codec: SOAP 1.2 envelopes, WS-Addressing and Faults for the OCPP SOAP
// dialects. The JSON packages never import this one (ADR 0017).
export {
  SOAP11_NAMESPACE,
  SOAP12_NAMESPACE,
  WSA_ADDRESSING_FAULT_ACTION,
  WSA_ANONYMOUS,
  WSA_FAULT_ACTION,
  WSA_NAMESPACE,
  cxfFaultAction,
  decodeSoap,
  encodeSoapFault,
  encodeSoapRequest,
  encodeSoapResponse,
  isReplyTo,
  soapContentType,
} from "./codec.js";
export type {
  SoapDecodeFailure,
  SoapDecodeOptions,
  SoapDecodeRefusal,
  SoapEncodeFailure,
  SoapFault,
  SoapFaultCode,
  SoapFaultOptions,
  SoapLimits,
  SoapMessage,
  SoapQName,
  SoapReplyAddressing,
  SoapReplyHeaders,
  SoapRequestAddressing,
  SoapRequestHeaders,
  SoapRequestOptions,
  SoapResponseOptions,
} from "./codec.js";
export { validateSoapPayload } from "./validation.js";
export type { SoapConstraint, SoapPayloadTarget, SoapValidationFailure } from "./validation.js";
export type {
  SoapDialect,
  SoapField,
  SoapMessageShape,
  SoapOperationShape,
  SoapPrimitive,
  SoapService,
  SoapVersion,
} from "./dialect.js";
