---
status: "accepted"
date: 2026-11-22
decision-makers: Julien Herr
---

# Keep `station` and `csms` as the role vocabulary

## Context and Problem Statement

The SDK names the two ends of an OCPP exchange in `Role` and in the direction
of observed traffic (`station-to-csms`, `csms-to-station`). Open OCPP Trace
v1.1 uses `cp-to-csms` and `csms-to-cp` for the same directions. Which
vocabulary should the public API use?

## Decision Drivers

- The public vocabulary must not depend on a trace format that can change on
  its own schedule.
- OCPP 1.6 says Charge Point and OCPP 2.x says Charging Station; the name
  should read correctly for both.
- Exports and tests already use `station` and `csms`.

## Considered Options

- `station`
- `cp`
- `charging-station`

## Decision Outcome

Chosen option: "`station`", because it is short, neutral between 1.6 and 2.x,
and keeps the public vocabulary independent of any trace format.

Open OCPP Trace stays an adapter. The mapping from `station-to-csms` to
`cp-to-csms` is documented in [wire inspection](../wire-inspection.md) and
implemented by the trace export (#37), not by the SDK's types.

### Consequences

- Good, because no public name, test or example changes, and the SDK does not
  follow Trace revisions.
- Good, because one vocabulary serves 1.6 and 2.x.
- Bad, because a consumer of Trace maps directions in an adapter.

## Pros and Cons of the Options

### `station`

- Good, because it is short and version-neutral.
- Good, because it is what the SDK already exports.
- Neutral, because it is not the term of either specification.

### `cp`

Directions as written by Open OCPP Trace v1.1.

- Good, because it matches Trace records without a mapping.
- Bad, because the public API would depend on a trace format.
- Bad, because 2.x calls the device a Charging Station.

### `charging-station`

The OCPP 2.x term.

- Good, because it is the 2.x term.
- Bad, because it is long in every type and direction name.
- Bad, because 1.6 says Charge Point.

## More Information

A rename to `cp` was prototyped and withdrawn (PR #64): the branch was not
merged and the SDK kept `"station"`, `"csms"`, `station-to-csms` and
`csms-to-station`. The Local Controller role of the OCPP 2.x matrix is still
open ([ADR 0001](0001-functional-session-api.md), #18).
