---
"@open-ocpp-stack/ocpp-ts": patch
---

A `refused-frame` event no longer carries a message id of any length from the peer: an id beyond the 36 UTF-16 code units of a message id (J16 §4.1.4, P4 §4.1.4) is cut to them and marked with `…`, so it has 37 UTF-16 code units at most. An id within the limit, empty included, is kept as it was read.
