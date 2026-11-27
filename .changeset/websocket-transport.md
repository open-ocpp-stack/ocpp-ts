---
"@open-ocpp-stack/ocpp-ts": minor
---

A WebSocket transport: `@open-ocpp-stack/ocpp-ts/transports/websocket` connects a station with `connectWebSocket` and listens for stations with `listenWebSocket`, through the adapter of the runtime: `wsClient` and `wsServerAdapter` for the `ws` package, `bunServerAdapter` for `Bun.serve`, and `globalClient` for the global `WebSocket`. The handshake negotiates `ocpp1.6`, `ocpp2.0.1` or `ocpp2.1` and checks the station identity of the URL; a refused one is a `HandshakeFailure`, returned to the station and told to the CSMS as `handshake-rejected`. Connections have `connection-opened` and `connection-closed` events, limits with defaults (1 MiB frames, pings every 30 s, 10 s handshakes, 64 pending handshakes) and a policy for a second connection of an identity (`replace` or `refuse`). `close` ends a connection or a listener. The package keeps zero runtime dependencies: `ws` is the host's. See `docs/websocket.md`.
