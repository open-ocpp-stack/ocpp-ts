---
"@open-ocpp-stack/ocpp-ts": minor
---

**Breaking:** remove the M0 `inspectWire` prototype and its `Frame` and `WireInspection` types from `/wire` and the root entry point; `decodeFrame(raw, { version })` is the only decoder. Sessions now decode incoming frames with it for their negotiated version, and frames the version refuses are ignored, with three exceptions: a CALL or SEND whose payload is not a JSON object (`null`, accepted on the wire, an array or a scalar) never reaches its handler and is reported by a new `invalid-payload` session event, the CALL being answered with the version's payload code (`FormationViolation` for 1.6, `ProtocolError` for 2.x); a CALLRESULT whose payload is not a JSON object (`null`, an array or a scalar) settles its pending call with a new `invalid-response` failure; and a CALLERROR refused only because its 2.x description exceeds 255 characters still settles its pending call as a `remote` error.
