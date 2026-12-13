# Interoperability

The SDK is run against independent OCPP implementations packaged by
[ocpp-interop v0.10.1](https://github.com/otfabric/ocpp-interop/releases/tag/v0.10.1):
a Mobility House station and a lorenzodonini ocpp-go CSMS. The current
results, cell by cell, are in [SDK runs](#sdk-runs), and
[continuous verification](#continuous-verification) says when CI runs them.
The [supported runtime and interoperability matrix](#supported-runtime-and-interoperability-matrix)
sums them up with the runtimes and adapters the SDK is tested on.
The OCPP-S transport of the SOAP package has a page of its own:
[SOAP interoperability](soap.md). So do OCPP 1.2J and 1.5J against SteVe:
[OCPP 1.2J and 1.5J interoperability](legacy-json.md).

The sections from [reproduce](#reproduce) to
[coverage and decisions](#coverage-and-decisions) describe
the reference baseline recorded in M0: a replay between the two pinned
adapters, with no SDK involved, which shows that the test bed interoperates on
its own before the SDK replaces one of its endpoints.

The M3 baseline shipped in the GitHub prerelease
[0.0.1-alpha.3](https://github.com/open-ocpp-stack/ocpp-ts/releases/tag/v0.0.1-alpha.3),
with no npm publication or attached artifact. Its
[summary](evidence/sdk/summary.json) records 21 cells: 10 pass, 1 known upstream
defect and 10 unsupported by peer. Only the 10 passing cells are successful
external interoperability. M3 is closed; the
[roadmap](../../ROADMAP.md#m3-closure-baseline) preserves the deferred qualification.

## Supported runtime and interoperability matrix

Two tables, each cell linked to its evidence: the SDK against the pinned peers,
then what each runtime and adapter is tested for. `docs/websocket.md`
§ [Runtimes](../websocket.md#runtimes) owns the transport guarantees and
limitations; the tables link it rather than restate them.
[`matrix.test.mjs`](../../scripts/interop/matrix.test.mjs) holds both to
[`summary.json`](evidence/sdk/summary.json): the grid must show every
combination it defines once, in its place, with its verdict and evidence link,
and § [Cells](#cells) every cell it records, by id, verdict and evidence link.

### Interop grid

One cell per SDK role, edition, exchange, peer and runtime, named by its
harness id and carrying the verdict the committed evidence records. Every
external cell runs at security profile 0, with no compression (§ [Cells](#cells)).

| Edition     | Exchange                | SDK role | Mobility House 2.1.0, Node 26.13.1                                                              | ocpp-go v0.19.0, Node 26.13.1                                                                   | Mobility House 2.1.0, Bun 1.4.5                          | ocpp-go v0.19.0, Bun 1.4.5                                                   |
| ----------- | ----------------------- | -------- | ----------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- | -------------------------------------------------------- | ---------------------------------------------------------------------------- |
| OCPP 1.6J   | BootNotification, Reset | CSMS     | `C-mh-16` [`pass`](evidence/sdk/16-C-mh-16.json)                                                | `C-go-16` `not-tested`                                                                          | `C-mh-16-bun` [`pass`](evidence/sdk/16-C-mh-16-bun.json) | `C-go-16-bun` `not-tested`                                                   |
| OCPP 1.6J   | BootNotification, Reset | Station  | `S-mh-16` `not-tested`                                                                          | `S-go-16` [`pass`](evidence/sdk/16-S-go-16.json)                                                | `S-mh-16-bun` `not-tested`                               | `S-go-16-bun` [`pass`](evidence/sdk/16-S-go-16-bun.json)                     |
| OCPP 1.6J   | Reconnect               | CSMS     | `C-mh-16-reconnect` `not-tested`                                                                | `C-go-16-reconnect` `not-tested`                                                                | `C-mh-16-reconnect-bun` `not-tested`                     | `C-go-16-reconnect-bun` `not-tested`                                         |
| OCPP 1.6J   | Reconnect               | Station  | `S-mh-16-reconnect` `not-tested`                                                                | `S-go-16-reconnect` [`pass`](evidence/sdk/16-S-go-16-reconnect.json)                            | `S-mh-16-reconnect-bun` `not-tested`                     | `S-go-16-reconnect-bun` [`pass`](evidence/sdk/16-S-go-16-reconnect-bun.json) |
| OCPP 2.0.1J | BootNotification, Reset | CSMS     | `C-mh-201` [`pass`](evidence/sdk/201-C-mh-201.json)                                             | `C-go-201` [`known-upstream-defect`](evidence/sdk/201-C-go-201.json)                            | `C-mh-201-bun` `not-tested`                              | `C-go-201-bun` `not-tested`                                                  |
| OCPP 2.0.1J | BootNotification, Reset | Station  | `S-mh-201` `not-tested`                                                                         | `S-go-201` [`pass`](evidence/sdk/201-S-go-201.json)                                             | `S-mh-201-bun` `not-tested`                              | `S-go-201-bun` `not-tested`                                                  |
| OCPP 2.1J   | BootNotification, Reset | CSMS     | `C-mh-21` [`pass`](evidence/sdk/21-C-mh-21.json)                                                | `C-go-21` [`unsupported-by-peer`](evidence/sdk/21-C-go-21.json)                                 | `C-mh-21-bun` `not-tested`                               | `C-go-21-bun` `not-tested`                                                   |
| OCPP 2.1J   | BootNotification, Reset | Station  | `S-mh-21` [`pass`](evidence/sdk/21-S-mh-21.json)                                                | `S-go-21` [`unsupported-by-peer`](evidence/sdk/21-S-go-21.json)                                 | `S-mh-21-bun` `not-tested`                               | `S-go-21-bun` `not-tested`                                                   |
| OCPP 2.1J   | SEND                    | CSMS     | `C-mh-21-send` [`unsupported-by-peer`](evidence/sdk/21-C-mh-21-send.json)                       | `C-go-21-send` [`unsupported-by-peer`](evidence/sdk/21-C-go-21-send.json)                       | `C-mh-21-send-bun` `not-tested`                          | `C-go-21-send-bun` `not-tested`                                              |
| OCPP 2.1J   | SEND                    | Station  | `S-mh-21-send` [`unsupported-by-peer`](evidence/sdk/21-S-mh-21-send.json)                       | `S-go-21-send` [`unsupported-by-peer`](evidence/sdk/21-S-go-21-send.json)                       | `S-mh-21-send-bun` `not-tested`                          | `S-go-21-send-bun` `not-tested`                                              |
| OCPP 2.1J   | CALLRESULTERROR         | CSMS     | `C-mh-21-callresulterror` [`unsupported-by-peer`](evidence/sdk/21-C-mh-21-callresulterror.json) | `C-go-21-callresulterror` [`unsupported-by-peer`](evidence/sdk/21-C-go-21-callresulterror.json) | `C-mh-21-callresulterror-bun` `not-tested`               | `C-go-21-callresulterror-bun` `not-tested`                                   |
| OCPP 2.1J   | CALLRESULTERROR         | Station  | `S-mh-21-callresulterror` [`unsupported-by-peer`](evidence/sdk/21-S-mh-21-callresulterror.json) | `S-go-21-callresulterror` [`unsupported-by-peer`](evidence/sdk/21-S-go-21-callresulterror.json) | `S-mh-21-callresulterror-bun` `not-tested`               | `S-go-21-callresulterror-bun` `not-tested`                                   |

The verdicts are those of § [Statuses](#statuses). A `not-tested` cell,
shown with the id it would have and no link, is a combination the harness
defines no cell for: no run recorded it, whatever the peer declares. Each
linked cell is detailed in § [Cells](#cells). The SDK's own evidence for SEND
and CALLRESULTERROR is listed in
§ [2.1 SEND and CALLRESULTERROR](#21-send-and-callresulterror), and
[#38](https://github.com/open-ocpp-stack/ocpp-ts/issues/38) tracks the
release-wide matrix.

### Runtimes and adapters

What each runtime and adapter is tested for, with the test, the
`package:verify` step or the evidence that shows it. Vitest runs on Node.js
26.13.1 only, the version [`mise.toml`](../../mise.toml) pins and
[`ci.yml`](../../.github/workflows/ci.yml) checks; its Bun tests spawn the Bun
1.4.5 that `mise.toml` pins. `package:verify`, also run by `ci.yml`, installs
the packed SDK in a consumer project on Node.js 22.13.0, 24.0.0, 24.22.3 and
26.0.0 (the floors of the `engines` range of
[`package.json`](../../packages/sdk/package.json) and a Node 24 update), on the
pinned Node.js 26.13.1 and on Bun 1.4.5
([`verify-package.mjs`](../../scripts/verify-package.mjs),
§ [verification](../package-boundaries.md#verification)). The interop cells
run in [`interop.yml`](../../.github/workflows/interop.yml). Nothing else is
probed in CI: the other Node.js versions of the range and browsers are untested.

OCPP 1.2 and 1.5 run over a memory link only, tested on Node.js
([`legacy-sessions.test.ts`](../../packages/sdk/test/legacy-sessions.test.ts)).
On 2.0.1J and 2.1J a session drops a signed CALL with no reply and no event
([incoming messages](../rpc.md#incoming-messages), #54).

| Runtime                                  | Adapter            | Editions over WebSocket                                                                                                                                                                         | Security profiles                                                                                                                            | Compression reporting (#284)                                      | Write bound (#283)                                                                         | Close codes                                                                                                                    | Verified by                                                    |
| ---------------------------------------- | ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------- |
| Node.js 26.13.1                          | `wsClient`         | 1.6J, 2.0.1J, 2.1J: [wire fixtures](../../packages/sdk/test/websocket-wire-fixtures.test.ts), [interop grid](#interop-grid) (Station, ocpp-go and Mobility House)                               | 0-3: [TLS](../../packages/sdk/test/websocket-tls.test.ts), [headers](../../packages/sdk/test/websocket-security.test.ts)                     | [test](../../packages/sdk/test/websocket-connect.test.ts)         | `writeTimeoutMs`: [test](../../packages/sdk/test/websocket-write-timeout-loopback.test.ts) | [1009](../../packages/sdk/test/websocket-connect.test.ts), [1001](../../packages/sdk/test/websocket-shutdown-loopback.test.ts) | Vitest in CI; interop.yml                                      |
| Node.js 26.13.1                          | `wsServerAdapter`  | 1.6J, 2.0.1J, 2.1J: [wire fixtures](../../packages/sdk/test/websocket-wire-fixtures.test.ts), [interop grid](#interop-grid) (CSMS)                                                              | 0-3: [TLS](../../packages/sdk/test/websocket-tls-listen.test.ts), [authorize](../../packages/sdk/test/websocket-authorize-loopback.test.ts)  | [test](../../packages/sdk/test/websocket-ws-server.test.ts)       | `writeTimeoutMs`: [test](../../packages/sdk/test/websocket-write-timeout-loopback.test.ts) | [test](../../packages/sdk/test/websocket-ws-server.test.ts)                                                                    | Vitest in CI; interop.yml                                      |
| Node.js 26.13.1                          | `globalClient`     | 1.6J: [`package:verify`](../../scripts/verify-package.mjs), [adapter tests](../../packages/sdk/test/websocket-client-adapters.test.ts)                                                          | 0-2: [headers](../../packages/sdk/test/websocket-security.test.ts); 3: [runtime limitation](../websocket.md#runtimes)                        | [test](../../packages/sdk/test/websocket-client-adapters.test.ts) | `maxBufferedBytes`: [test](../../packages/sdk/test/websocket-unreported-writes.test.ts)    | [test](../../packages/sdk/test/websocket-client-adapters.test.ts), [runtime limitation](../websocket.md#close-codes)           | Vitest and `package:verify` in CI                              |
| Node.js 22.13.0, 24.0.0, 24.22.3, 26.0.0 | `wsClient`         | 1.6J BootNotification: [`package:verify`](../../scripts/verify-package.mjs)                                                                                                                     | not tested                                                                                                                                   | not tested                                                        | not tested                                                                                 | not tested                                                                                                                     | `package:verify` in CI                                         |
| Node.js 22.13.0, 24.0.0, 24.22.3, 26.0.0 | `wsServerAdapter`  | 1.6J BootNotification: [`package:verify`](../../scripts/verify-package.mjs)                                                                                                                     | not tested                                                                                                                                   | not tested                                                        | not tested                                                                                 | not tested                                                                                                                     | `package:verify` in CI                                         |
| Node.js 22.13.0, 24.0.0, 24.22.3, 26.0.0 | `globalClient`     | 1.6J BootNotification: [`package:verify`](../../scripts/verify-package.mjs)                                                                                                                     | not tested                                                                                                                                   | not tested                                                        | not tested                                                                                 | not tested                                                                                                                     | `package:verify` in CI                                         |
| Bun 1.4.5                                | `bunServerAdapter` | 1.6J: [runtime test](../../packages/sdk/test/websocket-bun-server.test.ts), [`package:verify`](../../scripts/verify-package.mjs), [interop grid](#interop-grid) (`C-mh-16-bun`); 2.x not tested | 0-2: [unit test over a fake server](../../packages/sdk/test/websocket-bun-server.test.ts); 3: [runtime limitation](../websocket.md#runtimes) | [test](../../packages/sdk/test/websocket-bun-server.test.ts)      | `maxBufferedBytes`: [test](../../packages/sdk/test/websocket-bun-server.test.ts)           | [test](../../packages/sdk/test/websocket-bun-server.test.ts)                                                                   | Vitest spawning Bun in CI; `package:verify` in CI; interop.yml |
| Bun 1.4.5                                | `globalClient`     | 1.6J: [`package:verify`](../../scripts/verify-package.mjs), [interop grid](#interop-grid) (`S-go-16-bun`); 2.x not tested                                                                       | [TLS options, Bun stubbed under Node](../../packages/sdk/test/websocket-tls.test.ts); [guarantees](../websocket.md#runtimes)                 | [test](../../packages/sdk/test/websocket-bun-server.test.ts)      | `maxBufferedBytes`: [test](../../packages/sdk/test/websocket-bun-server.test.ts)           | [test](../../packages/sdk/test/websocket-bun-server.test.ts), [runtime limitation](../websocket.md#close-codes)                | Vitest spawning Bun in CI; `package:verify` in CI; interop.yml |
| Browsers                                 | `globalClient`     | untested                                                                                                                                                                                        | untested                                                                                                                                     | untested                                                          | untested                                                                                   | untested                                                                                                                       | none                                                           |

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

| Area                                | Release capability and M0 coverage                                                                                                                                                                                                                                  | Decision                                                                                                                                                                                                                            |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| OCPP 1.6J                           | The two reference peers negotiated 1.6J and exchanged calls in both directions.                                                                                                                                                                                     | Use the digest-pinned adapters as external station and CSMS peers of the SDK WebSocket transport. See [SDK runs](#sdk-runs) for the cells run so far.                                                                               |
| OCPP 2.0.1 JSON                     | Both adapters declare both roles. The upstream reports that ocpp-go v0.19.0 can encode absent optional `statusInfo` as `null` in responses such as `Reset`. This version was outside the replay.                                                                    | Include more than one external peer and keep the upstream defect distinguishable from SDK results.                                                                                                                                  |
| OCPP 2.1 JSON                       | Mobility House declares both roles for ordinary calls. This ocpp-go release lacks 2.1. Mobility House lacks `SEND` and `CALLRESULTERROR`. The release declares support for those frames in its cB-Sigma and ocpp-kit adapters. This version was outside the replay. | No other peer is pinned in M3: SEND and CALLRESULTERROR rest on the SDK's own tests, and the missing external evidence is stated in [2.1 SEND and CALLRESULTERROR](#21-send-and-callresulterror). #38 owns the release-wide matrix. |
| TLS, mutual TLS and compression     | The contract specifies security profiles and per-adapter capabilities. This replay used clear WebSockets on an isolated network. The ocpp-go CSMS lacks compression support.                                                                                        | Exercise security profiles with generated test certificates and choose compression peers by version and role.                                                                                                                       |
| SOAP                                | The adapter contract uses JSON over WebSockets.                                                                                                                                                                                                                     | Build separate 1.6 SOAP request, callback and fault coverage from the normative inputs and the reviewed [simulator inventory](fixtures.md).                                                                                         |
| Exact wire bytes and invalid inputs | JSONL captures semantic events, and upstream libraries can omit some fields or reject malformed payloads before writing them. The release offers some fixture-controlled fault responses.                                                                           | Use SDK codec-level golden-wire tests and a separate raw peer for invalid frames, recovery and byte preservation.                                                                                                                   |

Sources for the declared capabilities and defects are the pinned upstream
[capabilities](https://github.com/otfabric/ocpp-interop/blob/07f33a0c8a3d944a041a90cfc9a2889fafa5485a/docs/CAPABILITIES.md)
and [compatibility report](https://github.com/otfabric/ocpp-interop/blob/07f33a0c8a3d944a041a90cfc9a2889fafa5485a/docs/COMPATIBILITY.md).
The repository ships multi-architecture images and cross-stack self-tests.
The container contract is still at revision 0.8. Keep the pin when running
regressions and compare capability and fixture revisions on upgrade.

## Continuous verification

The job `sdk-interop` of [`interop.yml`](../../.github/workflows/interop.yml)
runs the [SDK runs](#sdk-runs) on GitHub's hosted runners. It packs the SDK,
runs every cell of every runtime, Node and Bun, against its pinned peer, and
checks the run against the committed evidence. `jdx/mise-action` installs both
runtimes from `mise.toml`.

### Triggers

It runs on a pull request and on a push to `main` that change one of these
paths, and by hand:

| Path                                                                                    | Why                                                                                                  |
| --------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `packages/sdk/src/transports/**`, `packages/sdk/src/rpc/**`, `packages/sdk/src/wire/**` | the code every exchange with a peer goes through                                                     |
| `packages/sdk/package.json`                                                             | the `ws` range and the exports the consumer imports                                                  |
| `package.json`, `bun.lock`                                                              | the build script and the dependency versions actually installed, `ws` included                       |
| `scripts/verify-package.mjs`                                                            | the reference packing, which `scripts/interop/consumer.mjs` copies: a change there may need its twin |
| `mise.toml`                                                                             | the Node and Bun versions the SDK runs on                                                            |
| `scripts/interop/**`                                                                    | the harness, its scenarios and the credential guard                                                  |
| `docs/interop/**`                                                                       | the peer pins in [pins.json](pins.json) and the committed evidence the run is compared with          |
| `.github/workflows/interop.yml`                                                         | the workflow itself, so that the pull request that changes it runs it                                |

A change outside these paths, a validation rule for example, can still turn
an exchange red: run the workflow by hand for it.

### What fails it

- A failed cell, or a harness that cannot run (Docker unavailable, a usage
  error): the harness exits non-zero.
- Any difference between the run's normalised evidence and
  [`evidence/sdk/`](evidence/sdk/), compared with `diff -ru`: a changed
  verdict or exchange, and a cell added or removed, since each cell is a file.
  A run that wrote no evidence fails too.
- A credential or an absolute host path in the run's evidence, found by
  `scripts/interop/check-evidence-secrets.mjs`, or evidence without any JSON
  file to scan.
- A run longer than 15 minutes.

The comparison and the guard run even when a cell failed, so one run reports
all three. When the install or the build fails, the harness never starts and
both are skipped: the failed step is the one to read.

A newer commit of a pull request cancels the older run of that pull request.
Each push to `main` and each manual run has a concurrency group of its own, so
none of them is cancelled by a later one.

CI never rewrites the documentation. When the difference is expected (new
scenarios, new pins), regenerate the evidence locally with `--write-evidence`
and commit it with the change.

### Cost

About 1.5 minutes of runner time per run. With the Node cells only, the
harness step took 70 s and the whole job about 85 s
([run 48173321962](https://github.com/open-ocpp-stack/ocpp-ts/actions/runs/48173321962)).
The Bun cells add a few seconds: locally, with the images cached, a run of
every runtime takes 57 s and a Node-only run (`--runtime node`) 53 s.

### Artifact

Every run, failed ones included, uploads the artifact `sdk-interop`, kept 14
days: `environment.json`, the raw outputs of each cell and the normalised
evidence in `evidence/`. It leaves out the installed consumers
(`consumer-*/node_modules`), Bun's install cache (`consumer-bun/bun-cache`)
and the tarballs (`packs`), which the commit reproduces. A re-run replaces the artifact of its run. The raw outputs hold
runner paths, which is why the guard scans `evidence/` only.

### Reproduce it locally

With the prerequisites of [Reproduce an SDK run](#reproduce-an-sdk-run):

```sh
mise exec -- bun run build
mise exec -- node scripts/interop/run-sdk.mjs <new-output-directory>
diff -ru docs/interop/evidence/sdk <new-output-directory>/evidence
mise exec -- node scripts/interop/check-evidence-secrets.mjs <new-output-directory>/evidence
```

### Not a required check

`sdk-interop` is not required to merge: GitHub leaves the checks of a
path-filtered workflow pending on a pull request outside its paths, so a
required one would block it for ever. The [merge policy](../merge-policy.md)
asks for it to be green when it ran, and
[`scripts/ruleset.test.mjs`](../../scripts/ruleset.test.mjs) refuses any job of
a path-filtered workflow as a required check.

### Run it by hand

A manual run needs the workflow on the default branch. GitHub's documentation
([`content/actions/how-tos/manage-workflow-runs/manually-run-a-workflow.md`](https://github.com/github/docs/blob/main/content/actions/how-tos/manage-workflow-runs/manually-run-a-workflow.md)):

> To trigger the `workflow_dispatch` event, your workflow must be in the default branch.

and
([`content/actions/reference/workflows-and-actions/events-that-trigger-workflows.md`](https://github.com/github/docs/blob/main/content/actions/reference/workflows-and-actions/events-that-trigger-workflows.md)):

> Once a workflow has run at least once, you can dispatch it against any branch or tag via the GitHub API or GitHub CLI.

So the pull request that adds `interop.yml` proves it through its
`pull_request` trigger. Once merged:

```sh
gh workflow run interop.yml --ref <branch>
```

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
Node and Bun are the versions pinned in `mise.toml`. A default run needs both
(`mise install`); `--runtime node` runs without Bun.

```sh
mise exec -- bun run build
mise exec -- node scripts/interop/run-sdk.mjs <new-output-directory> [--write-evidence] [--runtime <runtime>]
```

- The output directory must not exist: an existing one is a usage error. It
  receives `environment.json`, one directory of raw outputs per cell (peer
  JSONL and stderr, the peer's call result, the SDK's event lines and stderr,
  the assertions) and the normalised evidence in `evidence/`. The SDK and
  `ws` are packed once into `packs/` and installed into one consumer
  directory per runtime, `consumer-<runtime>/`: Node takes both, Bun the
  SDK alone, since under Bun the SDK serves through `Bun.serve` and
  `bunServerAdapter` and connects through the global `WebSocket`.
- A run covers the cells of every runtime. `--runtime` runs only the cells
  of one: `node` or `bun`.
- `--write-evidence` replaces the JSON files of
  [`evidence/sdk/`](evidence/sdk/) with the run's evidence. With `--runtime`,
  it replaces only the files of the cells run, keeps the other runtimes'
  files, removes those of cells no longer in the cell list, and writes a
  `summary.json` that still lists every cell, in the order of the cell list. When a cell failed, it leaves that directory
  untouched.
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
of its built-in fixture. The SDK answers it, then calls `Reset` once the
harness tells it, on its standard input, that the peer's call returned: the
peer logs its BootNotification result before it receives `Reset`, so its
events keep the same order in every run. The type of `Reset` depends on the
edition: `Soft` on 1.6, as the M0 baseline sends, and `Immediate` on 2.0.1
and 2.1, the fixture's `resetImmediate` sample. The SDK then closes the connection.
The verdict is asserted from both ends:

- the peer's call result: BootNotification `Accepted` in the cell's edition;
- the SDK's call result: Reset `Accepted`, and the peer received `Reset` with
  the edition's type;
- message-ID correlation, on the raw data before normalisation: the
  BootNotification ID of the peer's result equals the one the SDK answered,
  and the Reset ID of the SDK's result equals the one the peer received;
- the WebSocket subprotocol of the cell's edition: the peer's
  `connection-opened` reports the one negotiated on the wire, while the SDK's
  events do not carry it, so the SDK program derives it from the session's
  version (`ocpp` followed by the version, as the JSON binding spells it).
  The ocpp-go station reports `null` in every run (the
  [C-go-201 evidence](evidence/sdk/201-C-go-201.json)), which only that
  station is allowed; every other station must report the subprotocol;
- the lifecycle events of each end: `connection-opened`, `session-opened` and
  `connection-closed` from the SDK's endpoint events; `ready`,
  `connection-opened`, `call-received` and `connection-closed` from the
  peer's JSONL;
- the SDK closes the connection itself (its `connection-closed` has the
  initiator `local`), and both ends report the same close code when the peer
  reports one;
- the peer station exits 1 once the SDK closes the connection, as the
  container contract specifies for `client run`;
- the SDK process exits 0, which it does once the station replied to `Reset`,
  whatever the reply, the peer reports readiness, and nothing times out.

In a cell where the SDK is the station, the peer CSMS runs `server` and
publishes its port 9000 on the host's loopback, at an ephemeral port that
`docker port` reads. The SDK connects to `/ocpp/OT-FABRIC-TEST-001`, the
identity of the peer's built-in fixture, and sends that fixture's
BootNotification. Once the SDK reported the answer, the harness has the peer
call `Reset` on the SDK, with the edition's type as in a CSMS cell, and the
SDK answers `Accepted`. The SDK
closes the connection once that answer is written and the harness tells it,
on its standard input, that the peer's call returned: a close as soon as the
answer is written can cut the peer's call short, which then reports a lost
connection. `docker stop` then ends the peer.
The verdict is asserted from both ends:

- the SDK's call result: BootNotification `Accepted`;
- the peer's call result: Reset `Accepted` in the cell's edition, and the SDK
  received it with the edition's type;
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

A reconnect cell (`S-go-16-reconnect`, and `S-go-16-reconnect-bun` under
Bun) runs the SDK station through the loss of its CSMS. The SDK program
([`sdk-station-reconnect.mjs`](../../scripts/interop/sdk-station-reconnect.mjs))
connects with reconnection on, at a constant 500 ms backoff, and sends the
fixture's BootNotification. Once the SDK has an `Accepted` result (on any
other, the harness stops the peer and the cell fails) and the peer has
logged its `call-answered` (read from its logs for up to 10 s), the harness
kills the peer CSMS (`docker kill`: no close frame) and starts a fresh one
from the same image on the same host port, in up to 5 starts (4 retries),
500 ms apart, while the port is still taken. The SDK reconnects by its own policy, sends its
BootNotification again on the new session, and closes once the harness
releases it; `docker stop` then ends the second peer. The verdict is asserted
from both ends:

- both BootNotification results `Accepted`, each correlated by message ID
  with the one the first or the second peer received;
- the subprotocol `ocpp1.6` on both sessions, from the SDK and from each peer;
- the SDK loses the first connection as 1006, unclean, initiated by the
  network, and schedules reconnection attempt 1;
- the SDK reopens on a new connection and session, then closes it itself,
  1000 and clean: exactly two connections, two sessions and two boots;
- the second peer's lifecycle events, as in a station cell; the killed peer
  writes exactly `ready`, `connection-opened`, `call-received` and
  `call-answered`, in that order: no `connection-closed` or `stopped`;
- the first peer exits 137 (`SIGKILL`), the second exits 0 on `docker stop`;
- the SDK process exits 0, and nothing times out: the SDK must have its
  second BootNotification answered within 30 s of the second peer's
  readiness.

The timing stays out of the evidence: the SDK program prints only the first
`reconnect-scheduled` (attempt 1, the configured 500 ms delay) and writes
the number of attempts and the observed delay to its stderr, in the raw
outputs, since both vary between runs with how fast the fresh peer boots.
Only the SDK station can be the reconnecting side: a peer station exits once
the SDK CSMS closes the connection, as the container contract specifies for
`client run`, so it never reconnects.

### Statuses

| Status                  | Meaning                                                                                                                                                                                                                                                                                                                                                      |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `pass`                  | The cell ran and every assertion held.                                                                                                                                                                                                                                                                                                                       |
| `fail`                  | Any failure signal: a failed assertion, a peer exit other than 0 or 5, a peer exit 5 once the SDK was launched, a missing readiness file, a timeout, an SDK exit other than 0, nothing asserted, or peer capabilities that could not be read or whose shape the harness does not know.                                                                       |
| `unsupported-by-sdk`    | The cell was not run because the SDK declares a limitation for it, with its reason. A cell that ran is never classified so.                                                                                                                                                                                                                                  |
| `unsupported-by-peer`   | The peer's capabilities do not list the edition, or mark the role `supported: false` in it, or set to `false` the `features` flag of the frame a SEND or CALLRESULTERROR cell exercises, or omit from the peer role's `sends` or `handles` list an action a Boot/Reset cell drives; or the peer exited 5 before any network access, and nothing else failed. |
| `not-tested`            | The cell was not run, and neither side declares it unsupported; in the interop grid, also a combination the harness defines no cell for.                                                                                                                                                                                                                     |
| `known-upstream-defect` | The cell ran, and every failed assertion is explained by an upstream defect listed with its citation in the pinned compatibility report. It is never counted as a pass.                                                                                                                                                                                      |

Every failure signal makes the cell `fail`, never an unsupported status: a
failure wins over an unsupported status and over a listed upstream defect. A
listed defect also names the assertions, specific to it, that show it: a run
where any of them is missing or fails is `fail`, so a defect fixed upstream
turns its cell red instead of leaving it `known-upstream-defect` or passing it
silently. No SDK limitation is listed today, and one upstream defect is, for
`C-go-201` (see [Cells](#cells)).

### Evidence

[`evidence/sdk/`](evidence/sdk/) holds the committed evidence, written by
`--write-evidence`. [`summary.json`](evidence/sdk/summary.json) records the
ocpp-interop pin, the image digest of each peer and, per cell, its status,
reasons and evidence file. Each cell has one normalised file, named after its
edition and id, with the SDK's and the peer's events. Normalisation replaces
times, durations, ports, remote addresses and message, connection and run IDs
with placeholders and keeps their keys, so two runs on the same pins write the
same bytes. Regenerate the evidence when the scenarios or the pins change.

`environment.json` (the version of each runtime run, under `runtimes`, the
Docker server version, the image digests and the SHA-256 of the packed SDK)
is written to the output directory only. It differs from one machine to the
next and changes with every edit of the SDK's sources, through the tarball's
digest, so it is not committed.

### 2.1 SEND and CALLRESULTERROR

M3 has no external evidence for the 2.1 SEND (P4-21 §4.2.4) or
CALLRESULTERROR (P4-21 §4.1.3, §4.2.3) frames. The pinned peers declare
neither: Mobility House's 2.1 capabilities have `features.send` and
`features.callResultError` set to `false`, ocpp-go has no 2.1 at all, and no other peer is pinned (owner
decision). Each SDK role and peer still has a `-send` and a
`-callresulterror` cell, decided from the peer's capabilities alone: a
`false` flag or a missing edition makes it `unsupported-by-peer`, a flag that
is not a boolean makes it `fail`, and a peer that declared one would stop the
run, since no runner drives either frame yet. The Boot/Reset cells are also
`unsupported-by-peer` when the peer role's `sends` or `handles` list omits an
action they drive.

The SDK's own evidence for both frames lives in its tests instead:

- SDK↔SDK over a memory link:
  [`session-send.test.ts`](../../packages/sdk/test/session-send.test.ts) (SEND),
  [`session-call-result-error.test.ts`](../../packages/sdk/test/session-call-result-error.test.ts)
  (a CALLRESULTERROR sent, the invalid CALLRESULT that triggers it written
  by the test) and
  [`session-call-result-error-received.test.ts`](../../packages/sdk/test/session-call-result-error-received.test.ts)
  (a CALLRESULTERROR received, the frames written on the link by the test);
- SDK↔SDK over a WebSocket:
  [`websocket-wire-fixtures.test.ts`](../../packages/sdk/test/websocket-wire-fixtures.test.ts)
  (SEND only);
- unit, codec only: [`wire-golden.test.ts`](../../packages/sdk/test/wire-golden.test.ts)
  (both frames).

[#38](https://github.com/open-ocpp-stack/ocpp-ts/issues/38) tracks the
release-wide interoperability matrix.

### Cells

| Cell                      | SDK role | Peer                                                                                       | Edition     | Exchange                | Profile | Runtime      | Status                                                                |
| ------------------------- | -------- | ------------------------------------------------------------------------------------------ | ----------- | ----------------------- | ------- | ------------ | --------------------------------------------------------------------- |
| `C-mh-16`                 | CSMS     | Mobility House 2.1.0 station, ocpp-interop v0.10.1, [digest `sha256:8c71c8c5…`](pins.json) | OCPP 1.6J   | BootNotification, Reset | 0       | Node 26.13.1 | [`pass`](evidence/sdk/16-C-mh-16.json)                                |
| `S-go-16`                 | Station  | ocpp-go v0.19.0 CSMS, ocpp-interop v0.10.1, [digest `sha256:30f8a53e…`](pins.json)         | OCPP 1.6J   | BootNotification, Reset | 0       | Node 26.13.1 | [`pass`](evidence/sdk/16-S-go-16.json)                                |
| `S-go-201`                | Station  | ocpp-go v0.19.0 CSMS, ocpp-interop v0.10.1, [digest `sha256:30f8a53e…`](pins.json)         | OCPP 2.0.1J | BootNotification, Reset | 0       | Node 26.13.1 | [`pass`](evidence/sdk/201-S-go-201.json)                              |
| `C-mh-201`                | CSMS     | Mobility House 2.1.0 station, ocpp-interop v0.10.1, [digest `sha256:8c71c8c5…`](pins.json) | OCPP 2.0.1J | BootNotification, Reset | 0       | Node 26.13.1 | [`pass`](evidence/sdk/201-C-mh-201.json)                              |
| `C-go-201`                | CSMS     | ocpp-go v0.19.0 station, ocpp-interop v0.10.1, [digest `sha256:30f8a53e…`](pins.json)      | OCPP 2.0.1J | BootNotification, Reset | 0       | Node 26.13.1 | [`known-upstream-defect`](evidence/sdk/201-C-go-201.json)             |
| `S-mh-21`                 | Station  | Mobility House 2.1.0 CSMS, ocpp-interop v0.10.1, [digest `sha256:8c71c8c5…`](pins.json)    | OCPP 2.1J   | BootNotification, Reset | 0       | Node 26.13.1 | [`pass`](evidence/sdk/21-S-mh-21.json)                                |
| `C-mh-21`                 | CSMS     | Mobility House 2.1.0 station, ocpp-interop v0.10.1, [digest `sha256:8c71c8c5…`](pins.json) | OCPP 2.1J   | BootNotification, Reset | 0       | Node 26.13.1 | [`pass`](evidence/sdk/21-C-mh-21.json)                                |
| `S-go-21`                 | Station  | ocpp-go v0.19.0 CSMS, ocpp-interop v0.10.1, [digest `sha256:30f8a53e…`](pins.json)         | OCPP 2.1J   | BootNotification, Reset | 0       | Node 26.13.1 | [`unsupported-by-peer`](evidence/sdk/21-S-go-21.json)                 |
| `C-go-21`                 | CSMS     | ocpp-go v0.19.0 station, ocpp-interop v0.10.1, [digest `sha256:30f8a53e…`](pins.json)      | OCPP 2.1J   | BootNotification, Reset | 0       | Node 26.13.1 | [`unsupported-by-peer`](evidence/sdk/21-C-go-21.json)                 |
| `S-mh-21-send`            | Station  | Mobility House 2.1.0 CSMS, ocpp-interop v0.10.1, [digest `sha256:8c71c8c5…`](pins.json)    | OCPP 2.1J   | SEND                    | 0       | Node 26.13.1 | [`unsupported-by-peer`](evidence/sdk/21-S-mh-21-send.json)            |
| `S-mh-21-callresulterror` | Station  | Mobility House 2.1.0 CSMS, ocpp-interop v0.10.1, [digest `sha256:8c71c8c5…`](pins.json)    | OCPP 2.1J   | CALLRESULTERROR         | 0       | Node 26.13.1 | [`unsupported-by-peer`](evidence/sdk/21-S-mh-21-callresulterror.json) |
| `C-mh-21-send`            | CSMS     | Mobility House 2.1.0 station, ocpp-interop v0.10.1, [digest `sha256:8c71c8c5…`](pins.json) | OCPP 2.1J   | SEND                    | 0       | Node 26.13.1 | [`unsupported-by-peer`](evidence/sdk/21-C-mh-21-send.json)            |
| `C-mh-21-callresulterror` | CSMS     | Mobility House 2.1.0 station, ocpp-interop v0.10.1, [digest `sha256:8c71c8c5…`](pins.json) | OCPP 2.1J   | CALLRESULTERROR         | 0       | Node 26.13.1 | [`unsupported-by-peer`](evidence/sdk/21-C-mh-21-callresulterror.json) |
| `S-go-21-send`            | Station  | ocpp-go v0.19.0 CSMS, ocpp-interop v0.10.1, [digest `sha256:30f8a53e…`](pins.json)         | OCPP 2.1J   | SEND                    | 0       | Node 26.13.1 | [`unsupported-by-peer`](evidence/sdk/21-S-go-21-send.json)            |
| `S-go-21-callresulterror` | Station  | ocpp-go v0.19.0 CSMS, ocpp-interop v0.10.1, [digest `sha256:30f8a53e…`](pins.json)         | OCPP 2.1J   | CALLRESULTERROR         | 0       | Node 26.13.1 | [`unsupported-by-peer`](evidence/sdk/21-S-go-21-callresulterror.json) |
| `C-go-21-send`            | CSMS     | ocpp-go v0.19.0 station, ocpp-interop v0.10.1, [digest `sha256:30f8a53e…`](pins.json)      | OCPP 2.1J   | SEND                    | 0       | Node 26.13.1 | [`unsupported-by-peer`](evidence/sdk/21-C-go-21-send.json)            |
| `C-go-21-callresulterror` | CSMS     | ocpp-go v0.19.0 station, ocpp-interop v0.10.1, [digest `sha256:30f8a53e…`](pins.json)      | OCPP 2.1J   | CALLRESULTERROR         | 0       | Node 26.13.1 | [`unsupported-by-peer`](evidence/sdk/21-C-go-21-callresulterror.json) |
| `C-mh-16-bun`             | CSMS     | Mobility House 2.1.0 station, ocpp-interop v0.10.1, [digest `sha256:8c71c8c5…`](pins.json) | OCPP 1.6J   | BootNotification, Reset | 0       | Bun 1.4.5    | [`pass`](evidence/sdk/16-C-mh-16-bun.json)                            |
| `S-go-16-bun`             | Station  | ocpp-go v0.19.0 CSMS, ocpp-interop v0.10.1, [digest `sha256:30f8a53e…`](pins.json)         | OCPP 1.6J   | BootNotification, Reset | 0       | Bun 1.4.5    | [`pass`](evidence/sdk/16-S-go-16-bun.json)                            |
| `S-go-16-reconnect`       | Station  | ocpp-go v0.19.0 CSMS, ocpp-interop v0.10.1, [digest `sha256:30f8a53e…`](pins.json)         | OCPP 1.6J   | Reconnect               | 0       | Node 26.13.1 | [`pass`](evidence/sdk/16-S-go-16-reconnect.json)                      |
| `S-go-16-reconnect-bun`   | Station  | ocpp-go v0.19.0 CSMS, ocpp-interop v0.10.1, [digest `sha256:30f8a53e…`](pins.json)         | OCPP 1.6J   | Reconnect               | 0       | Bun 1.4.5    | [`pass`](evidence/sdk/16-S-go-16-reconnect-bun.json)                  |

The Bun cells take the assertions of `C-mh-16` and `S-go-16` unchanged. Under
Bun the SDK reports the close codes it reports under Node
([close codes](../websocket.md#close-codes)): 1001, clean, when the listener
closes (the Mobility House station reports 1001 too), and 1000, clean, when
the station closes (the ocpp-go CSMS reports `null`), each initiated by the
SDK.

`C-go-201` is `known-upstream-defect`. The ocpp-go v0.19.0 2.0.1 station
answers `Reset` with `"statusInfo": null` (ocpp-interop
`docs/COMPATIBILITY.md:300`), where the OCPP 2.0.1 `ResetResponse` schema
types `statusInfo` as an object (`StatusInfoType`). The SDK validates the
answer and refuses it as `invalid-response`, so only the assertion « SDK
Reset result is Accepted » fails. Two assertions show the defect, on the raw
data: the peer's `call-answered` for the SDK's `Reset`, same message ID,
carries `statusInfo: null`, and the SDK's result is `invalid-response`.
OCPP 2.0.1 has no CALLRESULTERROR, so the SDK writes nothing back for the
refused answer: the peer logs nothing more, and the SDK closes the
connection as in every CSMS cell.

In `S-go-201`, the ocpp-go CSMS's result document shows the SDK's `Reset`
answer as `{"status": "Accepted", "statusInfo": null}`. That is the peer
writing back the answer it decoded, with the same defect, not what the SDK
sent: the SDK's `call-answered` records `{"status": "Accepted"}`.
