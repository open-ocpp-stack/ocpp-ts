---
"@open-ocpp-stack/ocpp-ts": minor
---

`listenWebSocket` takes `limits.maxIdentityLength`, the most UTF-16 code units of a 1.6 identity once percent-decoded. A longer one is refused with 404 and told as `identity` / `too-long`, without the identity. No maximum by default, as OCPP 1.6 gives none, and `Infinity` says so too; any other value that is not an integer from 1 to 2^31 - 1 throws a `TypeError` before listening. A 2.0.1 or 2.1 identity keeps its 48 characters, whatever the option.
