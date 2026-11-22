---
"@open-ocpp-stack/ocpp-ts": patch
---

Share one `limits.maxIssues` budget across the DataTransfer `data` and CustomData registries: many invalid `customData` objects no longer yield more than `maxIssues` diagnostics, the CustomData walk stops once the budget is spent, and the list ends with one `maxIssues` diagnostic when any was dropped.
