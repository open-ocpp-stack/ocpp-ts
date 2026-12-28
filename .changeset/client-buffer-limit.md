---
"@open-ocpp-stack/ocpp-ts": patch
---

`connectWebSocket` hands its resolved `maxBufferedBytes` to `ClientAdapter.open`, in `limits`, so that an adapter that holds texts back can keep the check that the SDK makes on a socket without `sendWithCompletion` (#484).
