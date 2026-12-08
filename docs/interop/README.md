# Interoperability

The SDK is run against independent OCPP implementations packaged by
[ocpp-interop v0.10.1](https://github.com/otfabric/ocpp-interop/releases/tag/v0.10.1):
a Mobility House station and a lorenzodonini ocpp-go CSMS. The current
results, cell by cell, are in [SDK runs](#sdk-runs).

The sections up to [coverage and decisions](#coverage-and-decisions) describe
the reference baseline recorded in M0: a replay between the two pinned
adapters, with no SDK involved, which shows that the test bed interoperates on
its own before the SDK replaces one of its endpoints.

## Reproduce

The reference replay needs Docker Engine running, with access to GHCR to pull images. The release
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

| Area                                | Release capability and M0 coverage                                                                                                                                                                                                                                  | Decision                                                                                                                                              |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| OCPP 1.6J                           | The two reference peers negotiated 1.6J and exchanged calls in both directions.                                                                                                                                                                                     | Use the digest-pinned adapters as external station and CSMS peers of the SDK WebSocket transport. See [SDK runs](#sdk-runs) for the cells run so far. |
| OCPP 2.0.1 JSON                     | Both adapters declare both roles. The upstream reports that ocpp-go v0.19.0 can encode absent optional `statusInfo` as `null` in responses such as `Reset`. This version was outside the replay.                                                                    | Include more than one external peer and keep the upstream defect distinguishable from SDK results.                                                    |
| OCPP 2.1 JSON                       | Mobility House declares both roles for ordinary calls. This ocpp-go release lacks 2.1. Mobility House lacks `SEND` and `CALLRESULTERROR`. The release declares support for those frames in its cB-Sigma and ocpp-kit adapters. This version was outside the replay. | Evaluate those adapters by digest for the two new frame types. Use separate wire assertions for frame semantics.                                      |
| TLS, mutual TLS and compression     | The contract specifies security profiles and per-adapter capabilities. This replay used clear WebSockets on an isolated network. The ocpp-go CSMS lacks compression support.                                                                                        | Exercise security profiles with generated test certificates and choose compression peers by version and role.                                         |
| SOAP                                | The adapter contract uses JSON over WebSockets.                                                                                                                                                                                                                     | Build separate 1.6 SOAP request, callback and fault coverage from the normative inputs and the reviewed [simulator inventory](fixtures.md).           |
| Exact wire bytes and invalid inputs | JSONL captures semantic events, and upstream libraries can omit some fields or reject malformed payloads before writing them. The release offers some fixture-controlled fault responses.                                                                           | Use SDK codec-level golden-wire tests and a separate raw peer for invalid frames, recovery and byte preservation.                                     |

Sources for the declared capabilities and defects are the pinned upstream
[capabilities](https://github.com/otfabric/ocpp-interop/blob/07f33a0c8a3d944a041a90cfc9a2889fafa5485a/docs/CAPABILITIES.md)
and [compatibility report](https://github.com/otfabric/ocpp-interop/blob/07f33a0c8a3d944a041a90cfc9a2889fafa5485a/docs/COMPATIBILITY.md).
The repository ships multi-architecture images and cross-stack self-tests.
The container contract is still at revision 0.8. Keep the pin when running
regressions and compare capability and fixture revisions on upgrade.
The SDK conformance and interoperability matrix is tracked in
[#38](https://github.com/open-ocpp-stack/ocpp-ts/issues/38).

## SDK runs

The SDK runs on the host as a consumer of its packed tarball, never from its
sources. Each peer runs in a container pulled by the digest recorded in
[pins.json](pins.json). A cell is one combination of SDK role, peer, OCPP
edition, security profile and runtime.

### Reproduce an SDK run

Docker Engine must be running, with access to GHCR to pull the pinned images.
The peer container reaches the SDK on the host as `host.docker.internal`,
mapped with `--add-host=host.docker.internal:host-gateway`. The SDK listens on
`0.0.0.0` at an ephemeral port, so the host must accept connections from
Docker's networks. Once its arguments are checked, the harness checks
`docker info` before it creates or runs anything.
Node is the version pinned in `mise.toml`.

```sh
mise exec -- bun run build
mise exec -- node scripts/interop/run-sdk.mjs <new-output-directory> [--write-evidence] [--runtime node]
```

- The output directory must not exist: an existing one is a usage error. It
  receives `environment.json`, one directory of raw outputs per cell (peer
  JSONL and stderr, the peer's call result, the SDK's event lines and stderr,
  the assertions) and the normalised evidence in `evidence/`.
- `--runtime` selects the runtime the SDK runs under. `node`, the default, is
  the only one so far; only the cells of that runtime run.
- `--write-evidence` replaces the JSON files of
  [`evidence/sdk/`](evidence/sdk/) with the run's evidence. When a cell
  failed, it leaves that directory untouched.
- The script exits 0 when no cell failed, 1 when a cell failed or Docker is
  unavailable, and 2 on a usage error.

### What a cell asserts

Before a cell runs, the harness reads the peer's `print-capabilities`: a
cell whose edition or role the peer omits is not run. Every other cell is run
by the runner of its SDK role, and a cell whose role has no runner stops the
harness with an error rather than staying `not-tested`. The peer exits 5 on an
unsupported edition, role or profile before any network access: a peer
station is probed on a container with no network, and a peer CSMS that exits
5 before its readiness file appears stops the cell. Either way the cell stops
before the SDK is launched.

In a cell where the SDK is the CSMS, the SDK listens on the host and the peer
station connects to it. The harness has the station send the BootNotification
of its built-in fixture. The SDK answers it, then calls `Reset` with type
`Soft` once the harness tells it, on its standard input, that the peer's
call returned: the peer logs its BootNotification result before it receives
`Reset`, so its events keep the same order in every run. The SDK then closes
the connection. The verdict is asserted from both ends:

- the peer's call result: BootNotification `Accepted` in the cell's edition;
- the SDK's call result: Reset `Accepted`;
- message-ID correlation, on the raw data before normalisation: the
  BootNotification ID of the peer's result equals the one the SDK answered,
  and the Reset ID of the SDK's result equals the one the peer received;
- the WebSocket subprotocol of the cell's edition: the peer's
  `connection-opened` reports the one negotiated on the wire, while the SDK's
  events do not carry it, so the SDK program derives it from the session's
  version (`ocpp` followed by the version, as the JSON binding spells it);
- the lifecycle events of each end: `connection-opened`, `session-opened` and
  `connection-closed` from the SDK's endpoint events; `ready`,
  `connection-opened`, `call-received` and `connection-closed` from the
  peer's JSONL;
- the SDK closes the connection itself (its `connection-closed` has the
  initiator `local`), and both ends report the same close code when the peer
  reports one;
- the peer station exits 1 once the SDK closes the connection, as the
  container contract specifies for `client run`;
- the SDK process exits 0, the peer reports readiness, and nothing times out.

In a cell where the SDK is the station, the peer CSMS runs `server` and
publishes its port 9000 on the host's loopback, at an ephemeral port that
`docker port` reads. The SDK connects to `/ocpp/OT-FABRIC-TEST-001`, the
identity of the peer's built-in fixture, and sends that fixture's
BootNotification. Once the SDK reported the answer, the harness has the peer
call `Reset` with type `Soft` on the SDK, which answers `Accepted`. The SDK
closes the connection once that answer is written and the harness tells it,
on its standard input, that the peer's call returned: a close as soon as the
answer is written can cut the peer's call short, which then reports a lost
connection. `docker stop` then ends the peer.
The verdict is asserted from both ends:

- the SDK's call result: BootNotification `Accepted`;
- the peer's call result: Reset `Accepted` in the cell's edition, and the SDK
  received it with type `Soft`;
- message-ID correlation, on the raw data: the BootNotification ID of the
  SDK's result equals the one the peer received, and the Reset ID of the
  peer's result equals the one the SDK received;
- the WebSocket subprotocol of the cell's edition, as in a CSMS cell;
- the lifecycle events of each end: `connection-opened`, `session-opened`,
  `call-received` and `connection-closed` from the SDK; `ready`,
  `connection-opened`, `call-received`, `connection-closed` and `stopped`
  from the peer's JSONL;
- the SDK closes the connection itself, and both ends report the same close
  code when the peer reports one (the ocpp-go CSMS reports `null`, the
  contract's value for what it does not expose);
- the peer CSMS writes `stopped` and exits 0 on the `SIGTERM` of
  `docker stop`, as the container contract specifies for `server`;
- the SDK process exits 0, the peer reports readiness, and nothing times out.

### Statuses

| Status                  | Meaning                                                                                                                                                                                                                                                                                |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pass`                  | The cell ran and every assertion held.                                                                                                                                                                                                                                                 |
| `fail`                  | Any failure signal: a failed assertion, a peer exit other than 0 or 5, a peer exit 5 once the SDK was launched, a missing readiness file, a timeout, an SDK exit other than 0, nothing asserted, or peer capabilities that could not be read or whose shape the harness does not know. |
| `unsupported-by-sdk`    | The cell was not run because the SDK declares a limitation for it, with its reason. A cell that ran is never classified so.                                                                                                                                                            |
| `unsupported-by-peer`   | The peer's capabilities do not list the edition, or mark the role `supported: false` in it, or the peer exited 5 before any network access, and nothing else failed.                                                                                                                   |
| `not-tested`            | The cell was not run, and neither side declares it unsupported.                                                                                                                                                                                                                        |
| `known-upstream-defect` | The cell ran, and every failed assertion is explained by an upstream defect listed with its citation in the pinned compatibility report. It is never counted as a pass.                                                                                                                |

Every failure signal makes the cell `fail`, never an unsupported status: a
failure wins over an unsupported status and over a listed upstream defect. No
SDK limitation and no upstream defect is listed today.

### Evidence

[`evidence/sdk/`](evidence/sdk/) holds the committed evidence, written by
`--write-evidence`. [`summary.json`](evidence/sdk/summary.json) records the
ocpp-interop pin, the image digest of each peer and, per cell, its status,
reasons and evidence file. Each cell has one normalised file, named after its
edition and id, with the SDK's and the peer's events. Normalisation replaces
times, durations, ports, remote addresses and message, connection and run IDs
with placeholders and keeps their keys, so two runs on the same pins write the
same bytes. Regenerate the evidence when the scenarios or the pins change.

`environment.json` (Node version, runtime, Docker server version, image
digests and the SHA-256 of the packed SDK) is written to the output directory
only. It differs from one machine to the next and changes with every edit of
the SDK's sources, through the tarball's digest, so it is not committed.

### Cells

| Cell      | SDK role | Peer                                                                                       | Edition   | Profile | Runtime      | Status                                 |
| --------- | -------- | ------------------------------------------------------------------------------------------ | --------- | ------- | ------------ | -------------------------------------- |
| `C-mh-16` | CSMS     | Mobility House 2.1.0 station, ocpp-interop v0.10.1, [digest `sha256:8c71c8c5…`](pins.json) | OCPP 1.6J | 0       | Node 26.13.1 | [`pass`](evidence/sdk/16-C-mh-16.json) |
| `S-go-16` | Station  | ocpp-go v0.19.0 CSMS, ocpp-interop v0.10.1, [digest `sha256:30f8a53e…`](pins.json)         | OCPP 1.6J | 0       | Node 26.13.1 | [`pass`](evidence/sdk/16-S-go-16.json) |

The 2.0.1J and 2.1J cells are not yet run. They join this table with their
evidence as they land ([#29](https://github.com/open-ocpp-stack/ocpp-ts/issues/29)).
