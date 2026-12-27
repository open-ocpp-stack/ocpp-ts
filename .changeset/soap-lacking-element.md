---
"@open-ocpp-stack/ocpp-ts": patch
"@open-ocpp-stack/ocpp-ts-soap": patch
---

`submitUnchecked` and `uncheckedResponse` send on SOAP a payload that lacks a required element or has an empty required list.
