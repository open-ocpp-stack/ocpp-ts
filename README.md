# Open OCPP Stack TypeScript

The monorepo contains the independently consumable TypeScript SDK in `packages/sdk`.
The SDK targets Node.js 26.13.1 through 26.x and supports Bun 1.4.4.

## Development

Install [mise](https://mise.jdx.dev/) and run these commands from the repository root.

```sh
mise install
mise exec -- bun install --frozen-lockfile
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

See the [changelog](CHANGELOG.md) for user-facing changes.
