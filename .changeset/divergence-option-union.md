---
"@open-ocpp-stack/ocpp-ts": minor
---

**Breaking for types:** the `specificationDivergences` option of `createValidator` takes a level only when every version its `version` may be has specification divergences, as the option of `defineOffer` already did. A version typed as `"1.5" | "1.6"`, such as one read from a configuration, no longer compiles with a level, where it threw a `TypeError` at creation once the version was 1.6. `"1.2" | "1.5"` still takes one.
