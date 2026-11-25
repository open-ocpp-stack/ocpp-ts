---
"@open-ocpp-stack/ocpp-ts": patch
---

The types refuse a `dataTransfer` extension registry on OCPP 1.2, which has no DataTransfer, in `createValidator` and in `authorizeAction`: `ValidationExtensions<"1.2">["dataTransfer"]` is `never`. Generic versions, unions of versions and registries typed for no known version still take it, and `createValidator` still throws a `TypeError` on 1.2.
