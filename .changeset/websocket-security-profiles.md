---
"@open-ocpp-stack/ocpp-ts": minor
---

WebSocket connections have security profiles 1 to 3. `connectWebSocket` takes `security`: a Basic password at profiles 1 and 2 (the 1.6 `AuthorizationKey` in hexadecimal, sent as raw bytes, or the 2.0.1 and 2.1 `BasicAuthPassword`), TLS trust anchors at profile 2 and a client certificate at profile 3, each a value or a provider called once per attempt. A configuration that would lower the profile, or send credentials where they do not belong, is a `configuration` failure before any I/O, never a fallback. `listenWebSocket` takes `security` and, from profile 1, `authorize`, which gets the identity, the decoded credentials and a summary of the verified client certificate, and refuses with 401; a connection that is not TLS at profile 2 or 3, or has no verified client certificate at profile 3, is dropped. `wsClient` verifies the server and requires TLS 1.2 or above. No password, header, key or URL userinfo appears in events or failures.
