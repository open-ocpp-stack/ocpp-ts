---
"@open-ocpp-stack/ocpp-ts": minor
---

Add raw HTTP to `/lab` for OCPP-S negative tests, independent of the SOAP codec: `sendLabHttp` sends any body and headers through a `fetch` and reads the answer whole, and `createLabHttpServer` records every request and answer in the Lab's bounded capture and answers what the test says, with explicit waits that fail rather than answer for a request the capture lost.
