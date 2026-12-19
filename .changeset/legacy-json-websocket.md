---
"@open-ocpp-stack/ocpp-ts": minor
---

The WebSocket transport negotiates OCPP 1.2 and 1.5, as the `ocpp1.2` and `ocpp1.5` subprotocols of OCPP-J 1.6 §3.1.2, on the JSON binding this project derives, where `connectWebSocket` and `listenWebSocket` threw a `TypeError`. An endpoint that offers either has security profile 0 only: `connectWebSocket` refuses another with `unsupported-profile`, and `listenWebSocket` throws a `TypeError`. A strict replay against SteVe 3.15.0 and the differences it found are in `docs/interop/legacy-json.md`.
