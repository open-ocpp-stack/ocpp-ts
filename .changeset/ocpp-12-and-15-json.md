---
"@open-ocpp-stack/ocpp-ts": minor
---

**Breaking:** `Version` gains `"1.2"` and `"1.5"`, so a `Record<Version, …>` or an exhaustive `switch` needs two more entries, and `Version` is no longer assignable to `ProtocolProfile["version"]`: use that type in session code. The 1.2 and 1.5 releases of `sources.json` have no `edition`, `jsonSpecification` or `jsonSchema`.

Add OCPP 1.2 and 1.5 over JSON, derived by this project from the pinned WSDLs and OCPP-J 1.6: payload types in `./model/v12` and `./model/v15`, strict validation with the 84 derived schemas of `./validation/v12` and `./validation/v15`, rows in the action catalog, `authorizeAction` and the codec. The `specificationDivergences` option of `createValidator` ignores, reports in `warnings` or blocks what breaks one of 45 named rules, for points where the specifications and the WSDLs disagree. No session negotiates these versions. The binding is not an Open Charge Alliance (OCA) binding, and the project claims no conformance and no interoperability for it.
