# Repository instructions

Use English for code, documentation and commit messages. Follow
[CONTRIBUTING.md](CONTRIBUTING.md) for DCO, Conventional Commits, Changesets
and Keep a Changelog.

## Commands

```sh
mise install
mise exec -- bun install --frozen-lockfile --linker isolated
mise exec -- bun run check
mise exec -- bun run test
mise exec -- bun run build
mise exec -- bun run package:verify
```

For the complete runtime matrix, see [package verification](docs/package-boundaries.md).
For changes to supported editions or schemas, follow
[normative provenance](docs/normative-provenance.md) and verify the
official archive digests before regenerating the capability matrix. From M1,
the repository and the package may carry the official JSON schemas verbatim
(`packages/sdk/schemas/`, checked against its manifest) and types generated
from them without their `description` text. Keep source archives,
specification PDFs and WSDLs out of the repository and the package, and never
edit, format or lint the vendored schemas.

Add a focused regression test for behavior changes, and positive and negative
type tests for public API changes. Review generated diffs and run the
[reference interop replay](docs/interop/README.md) for changes to the harness.

Keep model and RPC free of SOAP and keep SOAP/XML dependencies outside the
JSON installation path. Keep SDK runtime independent of simulator code and
toolkit independent of the viewer. Follow the
[prototype decision record](docs/decisions/0001-functional-session-api.md) for session semantics
and stabilization criteria.
