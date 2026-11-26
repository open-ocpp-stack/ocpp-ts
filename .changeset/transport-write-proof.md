---
"@open-ocpp-stack/ocpp-ts": minor
---

Breaking: a write that the transport rejects, or that throws, ends its CALL or SEND as `outcome-unknown` with the reason `transport`, since a transport may fail after it has sent all or part of the text. A transport proves that nothing left by rejecting with `NotTransmittedError`, now exported by `/rpc`: the message then still ends as `transport`, not handed over. The memory link proves every write it refuses. A CALL refused without the proof keeps its place until its response deadline.
