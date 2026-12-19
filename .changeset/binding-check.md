---
"@open-ocpp-stack/ocpp-ts": minor
---

**Breaking:** `defineOffer` is JSON-only: `binding: "soap"` no longer compiles and throws a `TypeError` naming `defineSoapOffer`. The transport SPI gains `defineBindingOffer`, an offer whose payloads a binding check validates instead of the JSON schemas, with no fallback to them, and `PayloadRefusedError`, which turns a channel's encoder refusal into `invalid-payload` (ADR 0020).
