# M0 interoperability experiment

The experiment exercises the public container interface of
[ocpp-interop v0.10.1](https://github.com/otfabric/ocpp-interop/releases/tag/v0.10.1)
with a Mobility House station and a lorenzodonini ocpp-go CSMS. It evaluates
the reference test bed for M3 SDK integration. The two external adapters are
the endpoints under test. SDK interoperability will be measured in M3 by
connecting the SDK WebSocket transport to those reference peers.

## Reproduce

Docker Engine must be running, with access to GHCR to pull images. The release
supports Linux ARM64 and AMD64 containers. The replay uses Bash and jq on the
host. Image digests, source revisions and the SHA-256 of the upstream release
manifest are recorded in [pins.json](pins.json).

```sh
bash docs/interop/run-ocpp16j.sh /tmp/ocpp-interop-replay
```

Use a new output directory for each run. The script pulls the two pinned
images and reads the built-in 1.6 baseline fixture using `print-fixture`.
It puts both container endpoints on a fresh internal Docker network with no
published ports. Once each endpoint reports readiness, it issues the commands
below through the adapters' existing control sockets.

```sh
docker exec "$station" ocpp-interop call BootNotification --payload "$boot_payload"
docker exec "$csms" ocpp-interop call --station "$station_id" Reset --payload '{"type":"Soft"}'
```

The first command uses the station identity and boot payload from the baseline
fixture. The script checks that both answers are `Accepted` and matches the
message IDs against the receiving peer's events. The output includes the
adapter JSON results, lifecycle events as JSONL, and stderr captured separately.
The containers and network are removed on exit. See the pinned upstream
[container contract](https://github.com/otfabric/ocpp-interop/blob/07f33a0c8a3d944a041a90cfc9a2889fafa5485a/docs/CONTAINER_CONTRACT.md)
for the ready-file, fixture, result and event formats.

## Observed results

The replay succeeded on 2026-11-21 using
[Docker Engine 29.9.3 on Linux ARM64](evidence/environment.json). Both peers
reported the `ocpp1.6` WebSocket subprotocol on the same connection. The run
used security profile 0 and no compression. The station closed normally and
both adapters stopped. Both stderr streams were empty.

| Direction                                           | Call                     | Result                                                                                |
| --------------------------------------------------- | ------------------------ | ------------------------------------------------------------------------------------- |
| Mobility House 2.1.0 station → ocpp-go v0.19.0 CSMS | `BootNotification`       | `Accepted`, heartbeat interval 300 seconds. [Result](evidence/boot-notification.json) |
| ocpp-go v0.19.0 CSMS → Mobility House 2.1.0 station | `Reset` with type `Soft` | `Accepted`. [Result](evidence/reset.json)                                             |

The [station events](evidence/station.jsonl) and [CSMS events](evidence/csms.jsonl)
show each CALL at both endpoints. The run reached both calls without a blocker.

## Coverage and decisions

| Area                                | Release capability and M0 coverage                                                                                                                                                                                                                                  | Decision                                                                                                                                    |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| OCPP 1.6J                           | The two reference peers negotiated 1.6J and exchanged calls in both directions.                                                                                                                                                                                     | Use the digest-pinned adapters as external station and CSMS peers when the SDK WebSocket transport lands.                                   |
| OCPP 2.0.1 JSON                     | Both adapters declare both roles. The upstream reports that ocpp-go v0.19.0 can encode absent optional `statusInfo` as `null` in responses such as `Reset`. This version was outside the replay.                                                                    | Include more than one external peer and keep the upstream defect distinguishable from SDK results.                                          |
| OCPP 2.1 JSON                       | Mobility House declares both roles for ordinary calls. This ocpp-go release lacks 2.1. Mobility House lacks `SEND` and `CALLRESULTERROR`. The release declares support for those frames in its cB-Sigma and ocpp-kit adapters. This version was outside the replay. | Evaluate those adapters by digest for the two new frame types. Use separate wire assertions for frame semantics.                            |
| TLS, mutual TLS and compression     | The contract specifies security profiles and per-adapter capabilities. This replay used clear WebSockets on an isolated network. The ocpp-go CSMS lacks compression support.                                                                                        | Exercise security profiles with generated test certificates and choose compression peers by version and role.                               |
| SOAP                                | The adapter contract uses JSON over WebSockets.                                                                                                                                                                                                                     | Build separate 1.6 SOAP request, callback and fault coverage from the normative inputs and the reviewed [simulator inventory](fixtures.md). |
| Exact wire bytes and invalid inputs | JSONL captures semantic events, and upstream libraries can omit some fields or reject malformed payloads before writing them. The release offers some fixture-controlled fault responses.                                                                           | Use SDK codec-level golden-wire tests and a separate raw peer for invalid frames, recovery and byte preservation.                           |

Sources for the declared capabilities and defects are the pinned upstream
[capabilities](https://github.com/otfabric/ocpp-interop/blob/07f33a0c8a3d944a041a90cfc9a2889fafa5485a/docs/CAPABILITIES.md)
and [compatibility report](https://github.com/otfabric/ocpp-interop/blob/07f33a0c8a3d944a041a90cfc9a2889fafa5485a/docs/COMPATIBILITY.md).
The repository ships multi-architecture images and cross-stack self-tests.
The container contract is still at revision 0.8. Keep the pin when running
regressions and compare capability and fixture revisions on upgrade.
The SDK conformance and interoperability matrix is tracked in
[#38](https://github.com/open-ocpp-stack/ocpp-ts/issues/38).
