---
"@open-ocpp-stack/ocpp-ts": minor
---

Add `/lab`, a raw OCPP-J laboratory over WebSocket for negative tests: `connectLab` for a station and `listenLab` for a CSMS send any text or unchecked CALL, CALLRESULT and CALLERROR, capture every frame in a bounded ring that reports what it lost, and match replies explicitly, failing rather than answering for a frame the capture lost, with no endpoint or session behind them.
