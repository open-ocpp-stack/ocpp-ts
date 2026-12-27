---
"@open-ocpp-stack/ocpp-ts": patch
---

`createValidator` takes `formats: "ignore"`, which leaves `date-time` and `uri` unchecked and keeps every other rule with the same diagnostics and codes (#476). The default stays `"check"`.
