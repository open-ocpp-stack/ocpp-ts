// The OCPP-S transport: a station and a CSMS over HTTP, on the SDK's engine
// through its transport SPI (ADR 0019). Applications import this entry point,
// never `/rpc/transport`.
export { defineSoapOffer } from "./offer.js";
export type { SoapOfferOptions, SoapSessionOf, SoapVersionOf } from "./offer.js";
export { createSoapCsms } from "./csms.js";
export type { CallbackRefusedEvent, SoapCsms, SoapCsmsOptions } from "./csms.js";
export { createSoapStation } from "./station.js";
export type { SoapStation, SoapStationOf, SoapStationOptions } from "./station.js";
export { callbackAllowlist, normalizeCallback } from "./callbacks.js";
export type {
  CallbackOrigin,
  CallbackPolicy,
  CallbackRefusal,
  CallbackUrlOptions,
} from "./callbacks.js";
export { SoapHttpError, isConnectFailure } from "./channel.js";
export type { SoapDestination, SoapFetch, SoapFetchInit, SoapFetchResponse } from "./channel.js";
export type { SoapHttpRequest, SoapHttpResponse } from "./http.js";
