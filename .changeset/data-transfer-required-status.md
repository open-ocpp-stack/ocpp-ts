---
"@open-ocpp-stack/ocpp-ts": minor
---

A DataTransfer registration with `required: true` no longer refuses an `UnknownVendorId` or `UnknownMessageId` response without `data`: OCPP 1.6 core §4.3 says the data element SHALL not be present with `UnknownVendor`, so `required` now applies to a response only when its `status` is `Accepted` or `Rejected`, in every version, with or without `dataEncoding`. `defineDataTransfer` also takes `required: { request?: boolean, response?: boolean }` to ask for `data` in one direction only; `true` still stands for both, and any other value, an object that is not a plain object included, throws a `TypeError`.
