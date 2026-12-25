---
"@open-ocpp-stack/ocpp-ts": minor
---

**Breaking for types:** the declarations of the package keep the types that tell sessions, offers and endpoints apart, which the build dropped. Registered vendor actions and the session of a `createSoapStation` are accepted by `call`, `onCall` and `onCalls` again, and an endpoint, an offer or a session of one version no longer passes for one of another. Nothing changes at run time.
