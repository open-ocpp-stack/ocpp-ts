---
"@open-ocpp-stack/ocpp-ts": patch
---

The OCPP 1.2 `RemoteStartTransaction` request reports a `connectorId` of 0 or less (1.2 §6.22) on its own, with the new rule `1.2-remote-start-transaction-request-connector-id`: a second warning at `specificationDivergences: "warn"`, a second diagnostic at `"block"`, whose `code` stays `FormationViolation`. A positive or absent `connectorId` gives the same result as before.
