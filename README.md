# Open OCPP Stack TypeScript

The monorepo contains the independently consumable TypeScript SDK in `packages/sdk`,
its opt-in OCPP-S codec in `packages/soap` ([SOAP codec](docs/soap.md)), and an opt-in
mapping of the messages it observes to
[Open OCPP Trace](https://github.com/open-ocpp-trace/specification) records in
[`packages/trace`](packages/trace/README.md), not on npm yet.
The SDK supports Node.js 22.13+ within 22.x, Node.js 24.x and 26.x, and Bun
1.5.0. The workspace and CI pin Node.js 26.15.1 for builds and tooling.

The latest prerelease is
[`v0.0.1-alpha.9`](https://github.com/open-ocpp-stack/ocpp-ts/releases/tag/v0.0.1-alpha.9),
on npm under the `next` dist-tag:

```sh
npm install @open-ocpp-stack/ocpp-ts@next
npm install @open-ocpp-stack/ocpp-ts-soap@next # OCPP 1.2, 1.5 and 1.6 over SOAP only
```

It has what the simulator needs to drop its own RPC and schema packages: a CSMS in
memory for a client that is not an SDK station, and the schema files of OCPP 1.6, 2.0.1
and 2.1 as the Open Charge Alliance published them.
[`v0.0.1-alpha.8`](https://github.com/open-ocpp-stack/ocpp-ts/releases/tag/v0.0.1-alpha.8)
has what the sessions of the simulator need to take the CALLs of the CSMS: a CALL
left unanswered on purpose, the buffer limit for a client adapter, and the check of a
station identity before any connection. A session also takes less CPU for each message.
[`v0.0.1-alpha.7`](https://github.com/open-ocpp-stack/ocpp-ts/releases/tag/v0.0.1-alpha.7)
has what its migration needed first: a socket's proof that a text
never left, the schema value of each validation diagnostic, and validation without
formats.
[`v0.0.1-alpha.6`](https://github.com/open-ocpp-stack/ocpp-ts/releases/tag/v0.0.1-alpha.6),
the first version on npm, has what the TCK prototype and the migration audit of the
consumers found missing.
The TypeScript API work of M4.5 is complete in
[`v0.0.1-alpha.5`](https://github.com/open-ocpp-stack/ocpp-ts/releases/tag/v0.0.1-alpha.5).
M4 (SOAP and Lab) is complete in
[`v0.0.1-alpha.4`](https://github.com/open-ocpp-stack/ocpp-ts/releases/tag/v0.0.1-alpha.4),
as M3 (WebSocket and observability) was in
[`v0.0.1-alpha.3`](https://github.com/open-ocpp-stack/ocpp-ts/releases/tag/v0.0.1-alpha.3).
These three are GitHub prereleases only. The API may change from one prerelease to the
next: pin the exact version. See [publishing a prerelease](CONTRIBUTING.md#publishing-a-prerelease). See the [runtime and interoperability matrix](docs/interop/README.md#supported-runtime-and-interoperability-matrix)
for tested exchanges and limitations, and the [M4 handoff](ROADMAP.md#m4-execution-handoff)
for the next SOAP and Lab work. No OCA certification is claimed.

## Documentation

- [SDK specification](docs/specification/README.md) for current behavior,
  v1 contracts and open decisions.
- [Roadmap](ROADMAP.md) for delivery milestones and release criteria.
- [Test plan](docs/testing/test-plan.md) for T01–T110 and their evidence.
- [Reference sources](docs/reference-sources.md) and
  [research follow-ups](docs/research/interop-and-catalog.md).

## Development

Install [mise](https://mise.jdx.dev/) and run these commands from the repository root.

```sh
mise install
mise exec -- bun install --frozen-lockfile --linker isolated
mise exec -- bun run check
mise exec -- bun run test
mise exec -- bun run build
```

Vite+ runs formatting, linting and unit tests. TypeScript checks the strict public
contract and emits the SDK's ESM and declarations.

Original code is licensed under Apache-2.0. See [CONTRIBUTING.md](CONTRIBUTING.md)
for the Developer Certificate of Origin.

Verify the npm tarball from external Node and Bun projects with
`mise exec -- bun run package:verify`. See the
[package boundaries and M0 exit criteria](docs/package-boundaries.md).

[Validation](docs/validation.md) describes the payload checks, including the
`specificationDivergences` option for the points where the OCPP 1.2 and 1.5
specifications and WSDLs disagree.
[Sessions and RPC](docs/rpc.md) describes what a session does with each message, its
failures, its events and the answers it sends.
[WebSocket security](docs/websocket.md#security-profiles) describes the security profiles 0 to 3
of a station and of a listener, client certificates, and what each runtime and the
host must do.
[OCPP 1.2 and 1.5 over JSON](docs/legacy-ocpp-json.md) describes the JSON binding
this project derives for these versions, and compares it with OCPP 1.6.
[Property tests](docs/property-tests.md) describes the random tests of the
validation engine and the codec, and how to replay a failure.
[Security checks](docs/security-checks.md) describes the CI checks and the triage policy.
[Coverage](docs/coverage.md) describes what the tests must cover and how CI checks it.
[Performance](docs/performance.md) describes what the hot paths cost and how to measure them.
[Security policy](SECURITY.md) says how to report a vulnerability in private.
[Merge policy](docs/merge-policy.md) describes how a change reaches `main`.

Architecture decisions are recorded in [docs/decisions](docs/decisions/README.md).

See the [changelog](CHANGELOG.md) for user-facing changes.
