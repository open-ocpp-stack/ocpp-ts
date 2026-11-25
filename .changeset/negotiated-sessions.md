---
"@open-ocpp-stack/ocpp-ts": minor
---

Sessions are negotiated. `defineOffer` defines a profile of OCPP 1.6, 2.0.1 or 2.1 with its schemas and extension registries, `createStation` and `createCsms` take offers in order of preference, and `SessionOf` gives the sessions an endpoint can have. Breaking: `connectMemory` takes a station and a CSMS instead of two profiles and returns a `Result`, with a `no-common-offer` failure. Breaking: message ids are random UUIDs instead of `"1"`, `"2"`…, and come from the `ids` generator of the endpoint. `Session` has a fourth type parameter for the vendor actions of its offer.
