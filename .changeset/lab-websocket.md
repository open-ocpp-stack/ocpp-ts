---
"@open-ocpp-stack/ocpp-ts": minor
---

Add `/lab`, a raw OCPP-J laboratory over WebSocket for negative tests: `connectLab` for a station and `listenLab` for a CSMS send any text or unchecked CALL, CALLRESULT and CALLERROR, capture every frame within bounds, and match replies explicitly, with no endpoint or session behind them.
