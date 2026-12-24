---
status: "accepted"
date: 2026-11-25
decision-makers: Julien Herr
---

# Opt-in compatibility profiles

## Context and Problem Statement

[ADR 0006](0006-strict-validation-and-extension-registries.md) validates payloads strictly and
leaves relaxed modes to [#24](https://github.com/open-ocpp-stack/ocpp-ts/issues/24).
[ADR 0005](0005-versioned-ocpp-j-codec.md) leaves it the description of a CALLERROR that is too
long. Deployed stations deviate in known ways, such as a `null` in place of an absent optional
property, or another name for a property. How does an application accept a deviation that it
knows, without weakening what the session guarantees to it and to the others?

## Decision Drivers

- Strict is the default, and an offer without profiles behaves as before.
- A handler, or the caller of `call`, never gets a payload that its public type excludes.
- What is accepted is named, reviewed by the application, and reported with what was received.
- Nothing that an unauthenticated peer says of itself relaxes a check.
- No effect on the transport, TLS, authentication, the limits, or signed data that a rule can see.
- A hostile payload costs the peer its answer, not the session.

## Considered Options

For what selects a profile:

- Data on the offer
- Matching on the vendor, the model and the firmware in the SDK
- A global or validator-level tolerant mode
- Middleware

For when the rules run:

- On a payload that strict validation refuses, with a second validation
- On every payload, before validation

For the payload that a handler or a caller gets:

- A copy of the normalized payload
- The normalized payload, frozen

For what is reported:

- One event with the original and the normalized payload
- One event without payloads
- An event without payloads, and an opt-in capture of them on the offer
- An event without payloads, and a capture that each session subscribes to

For signed data:

- Rules are kept off `signedMeterValue`
- Rules are kept off every signed element
- Rules are kept off an inventory of signed data, checked against the schemas
- Nothing is guarded

## Decision Outcome

Chosen options: "Data on the offer", "On a payload that strict validation refuses, with a second
validation", "A copy of the normalized payload", "An event without payloads, and an opt-in capture
of them on the offer" and "Rules are kept off an inventory of signed data, checked against the
schemas". The review of #167 found the first guard, on `signedMeterValue` alone, too narrow.

No clause of the pinned editions speaks of such rules. All of this record is implementation
policy.

### Profiles

- A profile is plain data: an `id`, the versions it `appliesTo`, and a list of rules.
  `defineCompatibilityProfile` checks it and returns a deeply frozen copy.
- A profile is for the versions that a session has: OCPP 1.2, 1.5, 1.6, 2.0.1 and 2.1. (Amended
  on 2026-12-24 for [#171](https://github.com/open-ocpp-stack/ocpp-ts/issues/171): 1.2 and 1.5
  were refused until their JSON sessions existed.)
- A rule has an `id`, one CALL action that every version of the profile has, one direction
  (`incoming-request` or `incoming-response`), a `reason`, and one of three behaviors:
  `remove-null-optional-property`, `rename-property` and `accept-long-error-description`. There
  is no behavior for a length, a coercion, a default or an unknown property, and no function.
- `defineOffer` takes `compatibility: { mode, profiles }`. The mode is `strict` (the default),
  `audit` or `apply`. The options are read once and copied.
- A malformed `compatibility` is a `TypeError` in every mode, `strict` included: a bad mode, a
  `profiles` that is not a list, a malformed profile, one that does not list the version of the
  offer, or two with the same `id`. An unknown property of `compatibility` itself is refused by
  the types only.
- Nothing else selects a profile: no peer data, no negotiation, no version other than that of the
  session. Each side of a connection uses its own offer.
- A connection may replace the `compatibility` of the offer of a side, for itself alone:
  `connectMemory` takes `compatibility: { station?, csms? }`, each a `CompatibilityOptions` with the
  same defaults, `strict` included, and checked as that of the offer against the version negotiated,
  before the sessions open. The validator, the registries and the capture stay those of the offer.
  A CSMS serving stations of several kinds selects their profiles per authenticated connection on
  one endpoint (review of #167). The M3 transports keep this selection open: a call that opens one
  side, such as accepting a WebSocket connection, takes a bare `CompatibilityOptions`. With several
  common versions, the application gives profiles for the version that the connection negotiates,
  which M3 knows from the subprotocol before the session opens.
- An offer has no role. A rule for a message that the role of the endpoint never receives is not
  refused: it never runs.

### When rules run

- On a CALL that this side receives, and on a CALLRESULT that answers a CALL of this side. The
  checks keep their order, and strict validation comes first. Rules run only when it refuses a
  payload that is an object, the mode is `audit` or `apply`, and a rule exists for the action and
  the direction.
- Profiles run in the order of the offer, and rules in the order of each profile, each on what
  the one before left. A rule changes all the objects that it matches, or none: a rename is
  rejected when one of them already has the new name.
- **Only where strict validation points.** A rule matches an object only where a diagnostic of the
  strict failure is at or under its property, or, for a rename, where one at the object says that
  it misses a property or has one too many (`required`, `additionalProperties`: the engine reports
  them at the object, without the name). So `remove-null-optional-property` keeps a `null` that the
  schema accepts, such as `data` of a 2.0.1 `DataTransfer`, beside a `messageId: null` that it
  removes. The second validation alone did not prevent that: the result was valid, with a property
  less. The review of #167 found it, and this replaces "rules rely on the second validation". Two
  limits remain: a rename at an object that misses or has another property, and a rule after a
  rename, which finds no diagnostic in what was renamed, since the diagnostics name the payload as
  received.
- When a rule changed something, the result is validated again, by the same validator with the
  same registries. In `apply`, a valid result takes the place of the payload. In every other case,
  the outcome is the strict one, with the failure of the first validation. `audit` is always the
  strict outcome.
- **Depth and size guard.** No rule runs, and no event tells it, on a payload with an object or a
  list more than 64 levels below it, the default `maxDepth` of the schema engine. Freezing and
  copying a payload recurse, and the engine does not walk a property that the schema does not
  declare: a payload nested 100,000 deep would otherwise lose its strict answer. The same holds for
  a payload of more than 50,000 values: the properties and the items that it holds at any level. The
  number is implementation policy. A review copies the payload synchronously, the session does not
  limit the text it receives, and a refused text would otherwise cost many times its strict check.
  The guard itself does not recurse, and stops at either limit.
- **Bounds of the rules.** There is no global budget, but two bounds, both implementation policy.
  `defineCompatibilityProfile` refuses a profile of more than 64 rules, a programmer error like any
  other malformed profile. The rules of one message, over all the profiles of the offer, change at
  most 256 objects: each rule counts the objects it would change before it changes any, a rejected
  rule (`signed-data`, `target-exists`) counts none, and a rule that would go beyond stops them
  all. Nothing is applied, the message gets its strict outcome, in `apply` as in `audit`, and the
  event has the verdict `too-many-matches`, no rule outcome, and the capture no `normalized`. The
  rules run only where strict validation points, and it reports 100 issues at most, so it takes
  rules at several levels above them to go beyond. A limit in bytes of the texts received is the
  transport's: see issues #39 and #29. The budget over all the profiles is #180.
- **Late CALLRESULT.** On 2.1 a late CALLRESULT is checked for the sake of its CALLRESULTERROR
  ([ADR 0013](0013-send-and-callresulterror.md)). It is checked with the rules too, so that a
  response that is accepted in time is not refused late. A reply that strict does not check runs
  no rule.
- **Failure of the rules.** A review that throws leaves the strict outcome, without an event.
- **Never**: a SEND, a signed CALL, a CALLRESULTERROR, a duplicate or an unmatched reply, an
  action that the peer may not send, a payload that is not an object, a frame that the codec
  refuses (but for the next section), and everything that this side sends. A response that a
  handler gives is checked strictly.

### Over-long descriptions

`accept-long-error-description`, on 2.0.1 and 2.1, replaces the limit that ADR 0005 left closed,
for one action. It applies to a CALLERROR that has the id of the CALL of that action in flight and
whose only defect is a description over 255 characters (P4 Table 7, `string[255]`). `refused-frame`
is still emitted first. In `apply`, the CALL settles as `remote` with the full description. A
CALLERROR with another defect, or that is late, duplicate or unmatched, is as in strict. OCPP 1.6
sets no limit, so a profile that lists it cannot have the rule.

### The event

- One `compatibility` event at most for each message, and only when rules ran. It carries the mode,
  the `verdict` on what the rules make of the message (in `audit`, what `apply` would do), the
  strict `failure`, and the outcome of each rule: its profile, its id, and `applied`,
  `would-apply`, `skipped` or `rejected`. All of it is deeply frozen.
- It carries no payload: privacy by default. The project specification asks to "capture metadata
  by default and require bounded, redacted opt-in raw capture", and
  [#28](https://github.com/open-ocpp-stack/ocpp-ts/issues/28) for "default metadata-only,
  redacted" events: payloads can hold badge ids, transaction data, VINs or vendor data.
- The `capture` of the offer, when it has one, gets the payload as received, `original`, and as the
  rules make it, `normalized`, when they change it, with the event itself, right after its
  listeners. They are frozen and bounded by the guard below. A CALLERROR has no payload, and
  gives nothing to capture. The same capture gets the description and details of a
  CALLRESULTERROR ([ADR 0013](0013-send-and-callresulterror.md)): one mechanism for both. It
  is selected on the offer, as the profiles are; a capture that throws or rejects changes nothing.
- No raw text is kept or rewritten. The text of the frame stays with the transport or a
  [wire inspector](../wire-inspection.md).
- The event comes before `invalid-payload` and before the handler, and for a reply after the
  settlement of the CALL and before `invalid-response`.
- What the handler or the caller gets is a copy that it may change: no change reaches the event
  or the capture.

### Integrity

- `defineCompatibilityProfile` refuses a payload rule that would change signed data or what holds
  it, in any version of the profile, request and response alike. A rename is checked at the path
  it leaves and at the one it makes. In doubt, the rule is refused. The inventory
  (`src/compatibility/protected.ts`) holds, by version and action:
  - on, above and into: `signature` and `signingCertificate` of the firmware of the 1.6
    `SignedUpdateFirmware` and the 2.x `UpdateFirmware` requests, the `signedMeterValue` of a
    SampledValue in 2.x `MeterValues` and `TransactionEvent` (Datatypes §2.46 of P2-201, §2.92 of
    P2-21), a `null` one included, and on 2.1 the `signatureId` of a charging schedule and the
    `priceScheduleSignature` of a charging profile (ISO 15118-20 price schedules);
  - on, above and into: the `value` and the `format` of a SampledValue in 1.5 and 1.6
    `MeterValues` and `StopTransaction`. The value is signed when the format is `SignedData`,
    which only the payload tells, so both are kept off whatever the format; a removed
    `format: null` would make the value `Raw`, the default (1.6 Core §7.43). A rule on the list or
    on what holds it is refused too: it moves signed SampledValues. (Amended on 2026-12-24 for
    [#174](https://github.com/open-ocpp-stack/ocpp-ts/issues/174): the one exception is the rename
    of `values` to `value` that the GIR 1.5 page needs, in `MeterValues` and `StopTransaction`, on
    an incoming request and in no other form. It moves the list as it is, and the `value` and
    `format` of the list it renames are kept off as those of the list it makes;)
  - in every version and action, a path through a name with `signature`, `signed` or `signing`, in
    any case: a floor for what no schema declares, such as vendor data.
- That floor holds for what a rename moves too, when a message is received: a path of the profile
  cannot tell what an open object (`customData`, vendor data) holds. A rename whose moved value
  has, at any depth, a property whose name has `signature`, `signed` or `signing` is rejected
  (`signed-data`), in `audit` as in `apply`. It reads names only, not values: the review of the M2
  stack found a rename of an uninventoried container, which moved a signed `customData` property.
- A test walks the schemas of every version. It fails when a property whose name looks signed, or a
  `format` that may be `SignedData`, is not covered, and when an entry is no longer in the schemas.
- A rule cannot weaken TLS or accept a certificate, an identity or a larger message: it has no
  option for them. There is no TLS downgrade, and no CALL in place of a SEND that a peer does not
  take.
- A rule never translates between versions, and cannot name a vendor action. The payload of a
  DataTransfer or a `customData` that a rule changes is checked by the registries of the offer.

[RPC](../rpc.md#compatibility) describes the resulting behavior for applications.

### Consequences

- Good, because an offer without profiles, or in `strict`, behaves as before.
- Good, because a payload that `apply` accepts is one that strict validation accepts: no rule
  widens a type.
- Good, because `audit` measures a peer without accepting anything.
- Good, because a profile is reviewable data, and its `reason` travels with it.
- Neutral, because a refused payload that a rule changes is validated twice, and copied.
- Good, because a rule changes only what strict validation finds wrong: a valid property stays.
- Neutral, because a rule reads no schema itself: the diagnostics place it, and the second
  validation decides whether the result is valid.
- Bad, because a rule after a rename finds no diagnostic in what was renamed.
- Bad, because the application maps its stations to profiles by itself: by offer, or per
  connection. A connection without its own takes the profiles of its offer, whatever the station.
- Neutral, because the compatibility of a connection is compiled when it opens, where that of an
  offer is compiled once.
- Good, because an application that only listens to events never holds a payload of the peer.
- Bad, because what the capture gets is content of the peer, not redacted, and one capture serves
  every session of the offer: the application tells them apart by the event it gets.
- Good, because the inventory of signed data is checked against the schemas: a schema that gains a
  signed property fails a test until the inventory has it.
- Bad, because the inventory refuses harmless rules too: a rename of `MeterValue` to `meterValue`
  on 2.x, a removal of a `null` `signedMeterValue`, a vendor property whose name has `signed`.
- Bad, because a payload deeper or larger than the guard allows is refused without a compatibility
  event.
- Bad, because there were no rules for 1.2 and 1.5 before M4: no session had these versions, so
  `defineCompatibilityProfile` refused them rather than define a profile that nothing runs.
  Amended on 2026-12-24 (#171): their JSON sessions run profiles now.

Limits left to other issues:

- [#28](https://github.com/open-ocpp-stack/ocpp-ts/issues/28): endpoint events, redaction, and
  whether the capture moves to the endpoint.
- [#26](https://github.com/open-ocpp-stack/ocpp-ts/issues/26) and
  [#30](https://github.com/open-ocpp-stack/ocpp-ts/issues/30): TLS, certificates and XML safety
  (T69).

### Confirmation

- `compatibility-profile.test.ts` covers what a profile refuses, with the signed meter values.
  `compatibility-apply.test.ts` covers the rules on one payload, hostile ones included, and
  `compatibility.types.ts` the types.
- `session-compatibility.test.ts` covers the offer and the requests,
  `session-compatibility-replies.test.ts` the responses and the long descriptions, and
  `session-compatibility-strict.test.ts` that nothing else changes.
- `session-compatibility-extensions.test.ts` covers registries and versions, and
  `session-compatibility-safety.test.ts` signed data, what a station says of itself, the limits and
  a GetConfiguration value that is too long.
- `session-compatibility-properties.test.ts` compares the three modes on random payloads.
- `session-compatibility-connections.test.ts` covers the compatibility of a connection, and
  `compatibility.types.ts` its type.
- `session-events.types.ts` covers the event and its capture.

## Pros and Cons of the Options

### Data on the offer

- Good, because the application authorizes a profile where it authorizes a version.
- Good, because it can be tested, diffed and loaded from where the application trusts.
- Bad, because the rules of an offer apply to all the stations that take it.

### Matching on the vendor, the model and the firmware in the SDK

- Good, because the application would write less.
- Bad, because BootNotification is self-reported, and arrives on a session that is already open: a
  peer would relax its own checks.
- Bad, because the SDK would own a version range syntax and a policy for a station that changes.

### A global or validator-level tolerant mode

- Good, because one option covers every peer and every payload.
- Bad, because it relaxes the standard for all, `createValidator` included, for a deviation that
  nobody named. ADR 0006 rejects it.

### Middleware

- Good, because the placement is already there ([ADR 0015](0015-handlers-and-middleware.md)).
- Bad, because middleware never sees a payload that is refused, and cannot change the request: a
  strict check would have to be weakened for it.

### On a payload that strict validation refuses, with a second validation

- Good, because a payload that the standard accepts is never touched.
- Good, because the first failure stays the answer when the rules do not help.
- Bad, because a refused payload is validated twice.

### On every payload, before validation

- Good, because it is one pass.
- Bad, because a `null` that the schema accepts, as in `data` of a 2.0.1 DataTransfer, would be
  removed from a valid message.

### A copy of the normalized payload

- Good, because handlers get a payload that they may change, as in strict.
- Good, because a handler cannot change what the event shows.
- Bad, because it costs a copy.

### The normalized payload, frozen

- Good, because one object serves the event and the handler.
- Bad, because a handler that changes its request would throw, only on the messages of a deviating
  peer.

### One event with the original and the normalized payload

- Good, because the application sees what the deviation was and what was made of it.
- Bad, because payloads hold personal data, and nothing redacts them yet.

### One event without payloads

- Good, because it can be logged as it is.
- Bad, because the original of an accepted request would be lost to the application.

### An event without payloads, and an opt-in capture of them on the offer

- Good, because the event can be logged as it is, and the original stays available (#24).
- Good, because nothing is captured unless the configuration of the offer asks for it, as it
  asks for profiles.
- Neutral, because the capture tells sessions apart only by the event that it gets.
- Bad, because it is one more option of `defineOffer`, which #28 may move to the endpoint.

### An event without payloads, and a capture that each session subscribes to

- Good, because its content belongs to one session.
- Bad, because any code that holds a session could subscribe to it, and it adds a function to the
  public API before #28 designs the subscriptions of the endpoint.

### Rules are kept off `signedMeterValue`

- Good, because signed metering data is the case that a rule on a meter value meets, and the check
  is static.
- Bad, because it covers one element only.

### Rules are kept off every signed element

- Good, because it would leave nothing to the author.
- Bad, because the editions do not mark what a signature covers in a payload, so the list could not
  be shown to be complete, and a wrong entry would forbid a harmless rule.

### Rules are kept off an inventory of signed data, checked against the schemas

- Good, because a test ties the inventory to the schemas, and a name floor covers what they do not
  declare.
- Bad, because it refuses some harmless rules: in doubt, it refuses. A rule above the 1.5 and 1.6
  SampledValues is one, which the GIR 1.5 spelling needs.

### Nothing is guarded

- Good, because the author decides.
- Bad, because a rule could change signed metering data by accident.

## More Information

The editions are abbreviated as in the [OCPP-J codec](../ocpp-j-codec.md) page. This record takes
over what [ADR 0006](0006-strict-validation-and-extension-registries.md) and ADR 0005 left to #24,
and the limit of [ADR 0011](0011-rpc-engine-on-decoded-messages.md) on over-long descriptions. The
[design proposal](../specification/design-proposals.md#compatibility-profiles) says what was not
adopted.

Two bounds came after this record, both implementation policy described in
[Sessions and RPC](../rpc.md#when-rules-run). Since
[#191](https://github.com/open-ocpp-stack/ocpp-ts/pull/191), the profiles of an offer, or of one
side of a connection, hold at most 256 rules in all. Since
[#202](https://github.com/open-ocpp-stack/ocpp-ts/pull/202), the rules selected for a message,
times the values of its payload, are at most 300,000: there is now a budget per message, against
"There is no global budget" above. Beyond it no rule runs, and the event has the verdict
`over-budget`, so it is emitted although no rule ran.

Revisit with #28 for the redaction of what is captured, with a session that serves another version, and
with a deviation that no behavior covers.
