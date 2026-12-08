---
"@open-ocpp-stack/ocpp-ts": minor
---

Every listener of `bunServerAdapter` now gives `Bun.serve` a `backpressureLimit` of its `maxBufferedBytes` (4 MiB by default) plus 1024 bytes, with `closeOnBackpressureLimit: false`, instead of Bun's own default of 16 MiB. The SDK refuses a text before Bun would drop it: a station that stops reading now gets a `limit` event with the bound `write` and the end of its connection, whatever the bound, where before a bound above 16 MiB let Bun drop a text, which failed as not transmitted with no `limit` event and left the connection open. A text Bun takes with backpressure is taken, never reported as sent. A custom `ServerAdapter` receives the bound as an optional `maxBufferedBytes` in the options of `listen`, next to `maxFrameBytes`, so that a runtime with a limit of its own can set it above the bound. Under Bun, `globalClient` is now verified to be bounded by `maxBufferedBytes` against a peer that stops reading, as on Node.js.
