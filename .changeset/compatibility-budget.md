---
"@open-ocpp-stack/ocpp-ts": minor
---

The compatibility rules selected for a message, times the values of its payload, are at most 300,000 rule-value pairs. Beyond, no rule runs, the message gets its strict answer, and the `compatibility` event has the new verdict `over-budget` and no rule. An exhaustive `switch` over the verdicts needs a case for it.
