---
"@open-ocpp-stack/ocpp-ts-soap": patch
---

A response and a Fault that the SOAP transport writes for a request now carry a `MessageID` of their own and `To` the anonymous address, besides `RelatesTo`, as OCPP-S 1.6 §3.5 and §3.9 require. The OCPP-S station of ocpp-cp-simulator refused every response without them.
