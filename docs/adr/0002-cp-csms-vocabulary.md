# ADR 0002. CP and CSMS vocabulary

Status: proposed for the M1 model.

## Context

The editions the SDK supports name the device differently. OCPP 1.6 calls it
a Charge Point: its BootNotification request carries `chargePointVendor` and
`chargePointModel`. OCPP 2.0.1 and 2.1 call it a Charging Station: their
BootNotification request carries a `chargingStation` object. The M0 prototype
used `"station"` for the device role, a third name that matches neither
edition.

[Open OCPP Trace][trace] v1.1 records directions as `cp-to-csms` and
`csms-to-cp`, and the sibling gateway and simulator projects of the stack use
`cp` for the device side. Mapping `station` to `cp` at every boundary between
these projects adds a translation that carries no information.

## Decision

The SDK role identifiers are `cp` and `csms`. `ActionRole` adds
`local-controller` for the OCPP 2.x Local Controller. Every identifier that
names a side follows them: the `Role` and `ActionRole` types, the
`prototypeActions` keys, the `connectMemory` parameter `cpOffer` and the peers
it returns (`{ cp, csms }`), and the `WireDirection` values `cp-to-csms` and
`csms-to-cp`, which equal the Trace v1.1 directions.

`cp` is an identifier, not a claim about the edition. Prose and OCPP field
names keep the specification's device name: Charge Point for 1.6, Charging
Station for 2.0.1 and 2.1, and field names such as `chargePointId` or
`chargingStation` as the schemas define them.

## Consequences

- The change is breaking for `Role`, `ActionRole`, `connectMemory`,
  `WireDirection` and `prototypeActions`: code that passes `"station"`,
  reads `connectMemory(...).station` or matches `station-to-csms` no longer
  compiles.
- Untyped JavaScript callers that still pass `"station"` get the existing
  unknown-role refusal: `authorizeAction` throws a `TypeError`, an extension
  route naming `"station"` is refused, and `connectMemory(...).station` is
  `undefined`. Nothing else changes at runtime.
- A Trace mapper writes `direction` unchanged.
- Documentation may still say "station" or "charging station" when it
  describes the device rather than an SDK identifier.

[trace]: https://github.com/open-ocpp-trace/specification
