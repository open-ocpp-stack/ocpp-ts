---
"@open-ocpp-stack/ocpp-ts": minor
---

**Breaking:** remove the M0 `inspectWire` prototype and its `Frame` and `WireInspection` types from `/wire` and the root entry point; `decodeFrame(raw, { version })` is the only decoder. Sessions now decode incoming frames with it for their negotiated version, so `null` CALL and SEND payloads reach handlers and frames the version refuses are ignored, with two exceptions: a CALLRESULT whose payload is not a JSON object (`null`, an array or a scalar) settles its pending call with a new `invalid-response` failure, and a CALLERROR refused only because its 2.x description exceeds 255 characters still settles its pending call as a `remote` error.
