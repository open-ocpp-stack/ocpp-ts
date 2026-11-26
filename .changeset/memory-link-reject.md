---
"@open-ocpp-stack/ocpp-ts": minor
---

The memory link simulates a write whose outcome is unknown: a `reject` delivery, `{ kind: "reject", delivered, cause? }`, delivers the frame or not, then rejects the write with an `Error` that is not a `NotTransmittedError`, so a session ends the message as `outcome-unknown` with the reason `transport`. Other refused writes still reject with a `NotTransmittedError`.
