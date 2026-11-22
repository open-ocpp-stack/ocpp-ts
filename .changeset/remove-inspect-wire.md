---
"@open-ocpp-stack/ocpp-ts": minor
---

**Breaking:** remove the M0 `inspectWire` prototype and its `Frame` and `WireInspection` types from `/wire` and the root entry point; `decodeFrame(raw, { version })` is the only decoder. Sessions now decode incoming frames with it for their negotiated version, so `null` CALL, CALLRESULT and SEND payloads are accepted and frames the version refuses are ignored, except a CALLERROR refused only because its 2.x description exceeds 255 characters, which still settles its pending call as a `remote` error.
