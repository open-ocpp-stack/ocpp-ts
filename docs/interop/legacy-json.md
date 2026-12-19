# OCPP 1.2J and 1.5J interoperability

The `ocpp1.2` and `ocpp1.5` WebSocket subprotocols
([#90](https://github.com/open-ocpp-stack/ocpp-ts/issues/90)) carry the JSON
binding this project derives for OCPP 1.2 and 1.5
([ADR 0008](../decisions/0008-derived-json-binding-for-ocpp-12-and-15.md)), not an
OCA one. This page is what the SDK was run against, what the run shows and,
above all, every difference it found, with the owner's decision on each
(2026-12-14). None of them changes the SDK: the cells pin the current
behaviour, so that a change on either side fails the run.

## The peer

[SteVe](https://github.com/steve-community/steve) 3.15.0, the image and the
MariaDB of [`soap/steve/compose.yaml`](../../scripts/interop/soap/steve/compose.yaml),
by digest, is the only peer. It declares OCPP 1.2J, 1.5J and 1.6J, and it is a
CSMS only: the SDK is the station of every cell. Both directions are run on
that one connection: the station's CALLs, and SteVe's, which the harness asks
for through SteVe's REST API (`/api/v1/operations`), which waits for the
station's answer and reports how SteVe read it.

No pinned external 1.2J or 1.5J **station** exists, so the SDK's CSMS role on
these versions has no external evidence: it runs only against the SDK's own
station, on the loopback (`packages/sdk/test/websocket-sessions.test.ts`).

## The SDK's side: strict

Every cell offers one version, with the derived schemas,
`specificationDivergences: "block"` and no compatibility profile. A frame of
SteVe's that the SDK refuses is recorded as a refusal, never retried at a more
lenient level. What would make the SDK accept a difference is a compatibility
profile, and those are refused for 1.2 and 1.5 until
[#174](https://github.com/open-ocpp-stack/ocpp-ts/issues/174) and
[#171](https://github.com/open-ocpp-stack/ocpp-ts/issues/171).

## Cells

| Cell         | SDK role | Subprotocol | Exchanges                                                                                                                                                                                                                              | Evidence                                                  |
| ------------ | -------- | ----------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| `J-steve-12` | Station  | `ocpp1.2`   | the 9 station → CSMS actions of 1.2; the 9 CSMS → station actions of 1.2, RemoteStartTransaction twice (without and with `connectorId`), Reset last                                                                                    | [`J-steve-12.json`](evidence/legacy-json/J-steve-12.json) |
| `J-steve-15` | Station  | `ocpp1.5`   | the 10 station → CSMS actions of 1.5; the 15 CSMS → station actions of 1.5, RemoteStartTransaction twice, Reset last; and the two GetConfiguration SteVe sends of itself, waited for so that the wire's order is the same on every run | [`J-steve-15.json`](evidence/legacy-json/J-steve-15.json) |

A cell passes when the subprotocol is the one offered, every exchange runs in
order, the [differences](#differences) below are exactly as recorded, every
other exchange succeeds on both sides, the station handled each of SteVe's
CALLs it accepted once and no other, and the SDK refused nothing else. The
evidence keeps every frame of the connection, as sent and received, with ids,
times and the numbers SteVe draws from its database replaced.

## Security profiles

An endpoint that offers OCPP 1.2 or 1.5 has security profile 0 only
(owner's decision for M4, 2026-12-14):

- It is implementation policy, not a normative prohibition: the profiles are
  those of the 1.6 Security Whitepaper, which 1.2 and 1.5 do not have, and the
  SDK does not ascribe them to those versions after the fact. Nothing forbids
  securing such a connection by other means.
- An offer mixing 1.2 or 1.5 with a later version is refused as well above
  profile 0: `connectWebSocket` answers `unsupported-profile`,
  `listenWebSocket` throws a `TypeError`.
- The SDK never falls back to profile 0: a profile above 0 is refused before
  any I/O, never lowered.
- Securing legacy stations specifically, as a gateway or the simulator may
  need, is a separate study.

## Negotiation

SteVe selects the first token the station offers that it supports: `ocpp1.5`
before `ocpp1.6`, `ocpp1.6` before `ocpp1.5`, `ocpp1.2` before `ocpp1.5`
(checked by hand against the same build, not a cell). The cells offer one
version each.

## Differences

| #   | Version  | Exchange                                  | What happens                                                                                                                                                                                                                                                                                | Whose                                                                                | Decision                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| --- | -------- | ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D1  | 1.5      | MeterValues, station → CSMS               | SteVe answers `PropertyConstraintViolation` ("Invalid payload value (cannot understand one field)") to every 1.5 MeterValues that has `values`, an empty array included. Its log shows a `ClassCastException` in `MeterValue15Deserializer` (Jackson 3). Without `values`, it is accepted.  | SteVe 3.15.0, a defect: the payload is not read at all                               | No workaround in the SDK. Reported upstream with a minimal reproduction ([steve#2198](https://github.com/steve-community/steve/issues/2198)), fixed on SteVe's `master` (1ab8cdf, merged on 2026-12-15) but in no release yet, so not qualified here ([#357](https://github.com/open-ocpp-stack/ocpp-ts/issues/357) requalifies on the next release). The cell keeps the negative evidence of the pinned 3.15.0: a SteVe release with the fix fails the run, and is replayed and qualified when the pin moves. |
| D2  | 1.2      | RemoteStartTransaction with `connectorId` | SteVe sends the `connectorId` it is given, as the 1.2 WSDL has it. 1.2 §6.22 has no `connectorId`, and the divergence rule `1.2-remote-start-transaction-connector-id` refuses it at `"block"`: the station answers `FormationViolation`. Without `connectorId`, the same CALL is Accepted. | A divergence between the 1.2 specification and the 1.2 WSDL, which SteVe follows     | The refusal at `"block"` stays: it is the reading of the specification this project keeps. At `"warn"`, the default, the SDK accepts the CALL with a warning and hands the handler the `connectorId` as sent, never dropped. No compatibility rule: the divergence levels already cover it.                                                                                                                                                                                                                    |
| D3  | 1.2, 1.5 | UnlockConnector, CSMS → station           | The station answers `{"status":"Accepted"}`, a 1.2 and 1.5 status, and SteVe's JSON layer takes it; its REST API then reports an exception, `Accepted`, because `UnlockConnectorTask` converts the answer to the 1.6 statuses (`Unlocked`, `UnlockFailed`, `NotSupported`).                 | SteVe 3.15.0, above the wire: its operation layer reads a legacy answer as a 1.6 one | No change in the SDK: the wire exchange is correct. Reported upstream, apart from D1 ([steve#2199](https://github.com/steve-community/steve/issues/2199)), fixed on SteVe's `master` (d826893, merged on 2026-12-14) but in no release yet, so not qualified here ([#357](https://github.com/open-ocpp-stack/ocpp-ts/issues/357) requalifies on the next release). The cell keeps the exception the pinned 3.15.0 reports.                                                                                     |

### Observations that are not differences

- From 1.5, SteVe sends `GetConfiguration` with an empty `key` as soon as a
  JSON station connects, before it answers that station's BootNotification,
  and again once a `ChangeConfiguration` was Accepted. Both are valid 1.5
  requests, and the station answers them. 1.2 has no GetConfiguration, and
  SteVe sends neither.
- SteVe answers a station's DataTransfer `Rejected` (its handler is "not
  implemented"): a valid answer.
- SteVe's REST API takes the 1.5 enumeration spellings (`Inoperative`, `Soft`,
  `Full`), not the 1.6 constants: a fact about the harness, not the wire.

## What this shows, and what it does not

- The SDK's station negotiates `ocpp1.2` and `ocpp1.5` with SteVe, and every
  action of both versions crosses the wire in both directions, strictly
  validated, but for D1 and D2.
- Nothing here is an OCA conformance claim, and the binding remains this
  project's derivation (ADR 0008). One peer is one peer: a field SteVe never
  sends, or a bound it never reaches, is not tested by it.
- The CSMS role has no external evidence (see [the peer](#the-peer)).

## Reproduce

SteVe needs docker, as in CI:

```sh
bun run build
docker compose -f scripts/interop/soap/steve/compose.yaml up --detach --wait --wait-timeout 300
node scripts/interop/legacy-json/run-legacy-json.mjs NEW_OUTPUT_DIRECTORY [--write-evidence]
docker compose -f scripts/interop/soap/steve/compose.yaml down --volumes
```

The harness prepares SteVe through its database: it registers the stations of
the cells, and makes the admin account's password its API password, SteVe's
WebAPI being off until `web_user.api_password` is set. With a MariaDB that is
not the compose file's, `LEGACY_JSON_DB_CONTAINER=<container>` names the
container to `docker exec` into. A failure of that setup, or of SteVe's REST
API, is a harness failure, never evidence.

Start from an empty database, as `down --volumes` leaves it: a SendLocalList
with `updateType` `Full` sends every tag SteVe holds, so a tag left by another
run changes the evidence.

## Continuous verification

The job `legacy-json-interop` of [`interop.yml`](../../.github/workflows/interop.yml)
runs on the same triggers as [`sdk-interop`](README.md#triggers). It fails when
a cell fails, when the evidence differs from
[`evidence/legacy-json/`](evidence/legacy-json/) (each recorded cell is then
printed as an annotation of the run), or when the evidence holds a credential
or a host path. It uploads the artifact `legacy-json-interop`, kept 14 days,
with SteVe's log. Like `sdk-interop`, it is
[not a required check](README.md#not-a-required-check).
