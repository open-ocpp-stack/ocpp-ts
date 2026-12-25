---
"@open-ocpp-stack/ocpp-ts-soap": patch
---

`createSoapStation` and `createSoapCsms` keep the session type of a generic version: from the offer `defineSoapOffer({ version })` of a generic `V`, the station's `session` and the CSMS's `onSession` argument are `SoapSessionOf<V, R>`, a new type of `/transport`, rather than the union of every version's session ([#372](https://github.com/open-ocpp-stack/ocpp-ts/issues/372)). A version resolved to a union, such as `"1.2" | "1.5"`, gives the session of one of those versions, never 1.6's. `SoapStationOf` and `SoapVersionOf` are exported too, so that a wrapper returning the station can emit its declarations. A literal version is typed as before.
