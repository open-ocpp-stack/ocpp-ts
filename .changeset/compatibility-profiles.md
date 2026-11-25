---
"@open-ocpp-stack/ocpp-ts": minor
---

A new `/compatibility` entry point exports `defineCompatibilityProfile`, which checks and freezes an opt-in profile of named rules for the deviations of a peer: `remove-null-optional-property` and `rename-property` on a JSON Pointer path, and `accept-long-error-description` on OCPP 2.0.1 and 2.1. A rule concerns one CALL action that every version of the profile has, and one direction. No session uses profiles yet: everything stays strict.
