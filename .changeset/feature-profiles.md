---
"@open-ocpp-stack/ocpp-ts": minor
---

The `model` entry point has the OCPP 1.6 feature profiles (1.6 §3.3 and its erratum 3.2, §9.1.29): the type `FeatureProfile16`, `featureProfiles16` (the 28 core actions, each in one profile), `featureProfileOf16(action)`, which is `undefined` for the Security Whitepaper and vendor actions, and `parseSupportedFeatureProfiles(value)`, which reports the profiles a `SupportedFeatureProfiles` value names, the unknown items and the duplicates. They only inform: no session reads them.
