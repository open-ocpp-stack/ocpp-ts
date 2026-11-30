---
"@open-ocpp-stack/ocpp-ts": minor
---

`authorize` can refuse an identity it does not know with `{ ok: false, reason: "unknown-identity" }`, at every security profile: the listener answers 404, as to a malformed identity, and tells `handshake-rejected` with `{ kind: "identity", reason: "unknown" }`. This follows the 404 that OCPP-J asks for (SHOULD) for an identity the CSMS does not recognize, and tells the peer which identities exist, so it is the application's choice. A plain `{ ok: false }`, or any other reason, still answers 401 with `WWW-Authenticate: Basic`.
