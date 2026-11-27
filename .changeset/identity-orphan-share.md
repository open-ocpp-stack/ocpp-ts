---
"@open-ocpp-stack/ocpp-ts": patch
---

The sessions of one station identity open at once share `handlers.maxOrphanedPerIdentity`: a session also counts the handlers still running in the other open sessions of its identity, besides those that outlived their connection, and refuses new CALLs and SENDs with the `bound` `orphaned-per-identity` at the bound. An identity's count now passes the bound by at most `maxInFlight + maxOverdue - 1` (79 by default), however many sessions it opens, so one identity alone no longer reaches `maxOrphaned` with the defaults. A single session behaves as before.
