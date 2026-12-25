---
"@open-ocpp-stack/ocpp-ts": minor
---

**Breaking:** the receipt of `send` and `callResultError` has `taken: true` in place of `written: true`, in `WriteReceipt` and `CallResultErrorReceipt` ([#295](https://github.com/open-ocpp-stack/ocpp-ts/issues/295)). The transport took the text: neither the peer nor the socket confirmed that it was written, as before. Read `result.value.taken` where the code read `result.value.written`; nothing changes on the wire.
