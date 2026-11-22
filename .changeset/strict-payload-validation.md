---
"@open-ocpp-stack/ocpp-ts": minor
---

Add strict payload validation for OCPP 1.6, 2.0.1 and 2.1: the `./validation/v16`, `./validation/v201` and `./validation/v21` entry points ship the vendored OCA JSON schemas, `createValidator` checks payloads with an internal JSON Schema subset engine (no `eval`, no dependency) and reports each version's OCPP error codes, `authorizeAction` checks an action's version, frame and direction, and extension registries add vendor actions, DataTransfer data and CustomData schemas per validator.
