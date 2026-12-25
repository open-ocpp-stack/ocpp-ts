---
"@open-ocpp-stack/ocpp-ts-soap": minor
---

**Breaking for types:** `defineSoapOffer` requires its `version` whenever a type argument names 1.2 or 1.5 ([#391](https://github.com/open-ocpp-stack/ocpp-ts/issues/391)). `defineSoapOffer<"1.2">()` and `defineSoapOffer<"1.5">({})` compiled as 1.2 and 1.5 offers and created 1.6 ones, so an endpoint of that offer was typed with a session of a version it did not open. They no longer compile; `defineSoapOffer()`, `defineSoapOffer({})` and the same calls with the type argument `"1.6"` are 1.6 offers, as before.
