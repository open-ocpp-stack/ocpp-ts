---
"@open-ocpp-stack/ocpp-ts": minor
---

Handlers that outlive their connection keep counting across reconnections. `createStation` and `createCsms` take `handlers: { maxOrphanedPerIdentity, maxOrphaned }`, 64 and 4,096 by default: while that many handlers left by ended connections have not ended, of one station identity or of the endpoint, its sessions refuse new CALLs with `GenericError` and drop new SENDs, with an `overload` event whose `bound` is `orphaned-per-identity` or `orphaned`. A handler that ends frees its place.
