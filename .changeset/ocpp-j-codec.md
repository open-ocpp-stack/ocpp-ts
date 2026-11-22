---
"@open-ocpp-stack/ocpp-ts": minor
---

Add a version-aware OCPP-J codec to `/wire`: `decodeFrame` and `encodeFrame` for OCPP 1.6, 2.0.1 and 2.1, per-version frame types, RPC error code tables and the `isRpcErrorCode` guard, and the response a refused frame is owed returned as data.
