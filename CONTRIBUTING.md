# Contributing

Sign off each commit with `git commit --signoff` to certify the
[Developer Certificate of Origin 1.1](https://developercertificate.org/).
Use the same name and email in the sign-off and commit author fields. CI checks
each commit introduced by a pull request or pushed to `main`. The only exception is Dependabot,
which signs off as `dependabot[bot] <support@github.com>`.

## Commit messages

Use [Conventional Commits 1.0.0](https://www.conventionalcommits.org/en/v1.0.0/).
Use `feat` for features, `fix` for bug fixes, and a descriptive type such as
`docs` or `chore` for other changes. A scope is optional. Indicate a breaking
change with `!` before the colon or a `BREAKING CHANGE: <description>` footer.
Leave a blank line before any body or footers.

```sh
git commit --signoff -m "feat(rpc): expose local send receipts"
```

CI checks commit headers and the separator before the body or footers. It refuses
[instructions to skip the workflows](docs/merge-policy.md#skip-instructions) in any
part of a message.

## Pull requests and merging

- Write the title of a pull request as a Conventional Commit header, without its
  number and without an instruction to skip the workflows: it becomes the subject
  of the squash commit. CI checks it, and checks it again when it is edited.
- Until the first distributable version, the owner (`juherr`) reviews every pull
  request and gives the go-ahead for its merge. After it, the other maintainer
  reviews: see the [interim policy](docs/merge-policy.md#interim-policy).
- The [required checks](docs/merge-policy.md#interim-policy) are green, and the
  branch is up to date with `main`. Update it with a rebase: CI refuses the merge
  commit of "Update branch", whose header is not conventional.
- Merge by squash. Keep the `Signed-off-by` lines in the message, as its last
  paragraph. GitHub makes the author of the pull request the author of the squash
  commit, and the push check wants that author's sign-off too: a pull request
  whose commits someone else authored for the owner, an agent included, carries
  the owner's `Signed-off-by` in each commit, beside the author's, with the
  owner's agreement, so that the default squash message keeps it.

A ruleset of GitHub enforces the approval, the required checks and the squash on `main`,
but the maintainers can bypass it. The [merge policy](docs/merge-policy.md) gives the
details.

## TypeScript

The [audit of the TypeScript API](docs/research/typescript-api-audit.md) gives the reasons.

- **Inference first.** A caller writes no type argument and no cast in ordinary use. Before
  adding a type parameter, write the call that needs it.
- **Validate at the boundary.** What comes from a peer, a file or an application is
  `unknown` until a check has read it. A generated type does not prove that a payload is
  valid.
- **Justify an assertion.** `as`, `!` and `any` are allowed where the compiler cannot follow
  a check that the code has made. When that check is not in view, a comment names it.
  Never use one to silence an error that a caller would then meet.
- **Test the type.** A change of a public type has a positive test and a negative one, with
  `// @ts-expect-error <reason>`, in `packages/sdk/test/*.types.ts`. `package:verify` runs
  them on the packed declarations.
- **Export what a declaration names.** An application that exports a value of the SDK must
  be able to emit its declarations: a type that appears in one is public.
- **Mind the errors and the cost.** Read the message a wrong call gives. For a change of the
  generic types of sessions, compare the instantiations before and after.

## Changelog

Record notable user-facing changes in the [changelog](CHANGELOG.md) under
`Unreleased`. Group entries under the applicable Keep a Changelog headings
`Added`, `Changed`, `Deprecated`, `Removed`, `Fixed`, or `Security`. Describe
the impact for users and call out breaking changes. At release time, move the
entries into a versioned section with the release date in `YYYY-MM-DD` format
and update the comparison links.

## Versioning

For a package change that should ship in a later release, run
`mise exec -- bun run changeset:add` and include the resulting Changeset. When
preparing a release, `mise exec -- bun run changeset:version` applies the
queued version bumps, including to the private alpha SDK. It leaves the alpha
series: a `minor` bump of `0.0.1-alpha.1` gives `0.1.0`. While the SDK stays in
that series, write the next `0.0.1-alpha.N` by hand in every `package.json` file of `packages/`
afterwards, and in the peer range of the SOAP and trace packages, then refresh `bun.lock` with `bun install`. The root changelog
is maintained by hand in Keep a Changelog format. Update it in the release
change alongside the version bump.

### Publishing a prerelease

A `0.0.1-alpha.N` prerelease is a tag and a GitHub prerelease of three packages,
`@open-ocpp-stack/ocpp-ts`, `@open-ocpp-stack/ocpp-ts-soap` and
`@open-ocpp-stack/ocpp-ts-trace`, in one version. The owner
enabled npm releases on 2026-12-27: it goes to npm under the `next` dist-tag,
not `latest` (#338); the stable release is #41. The SOAP package
stays an install of its own, but is released with the SDK, so that a consumer can
migrate its SOAP too (owner's decision, 2026-12-26). Nothing reaches npm without a maintainer's
2FA: the maintainers can bypass the ruleset of `main`, and no environment reviewer is
documented yet
([merge policy](docs/merge-policy.md)), so the workflow only
**stages** a version, and an owner approves it on npm.

The `Release` workflow (`.github/workflows/release.yml`) builds from a clean
install on a commit that must be on `main`, runs `check`, `test`, `build` and
`package:verify`, and keeps the verified tarballs with their evidence (commit,
`sha512` integrity, `sha256`, size and file list; `evidence.json` for the SDK,
`evidence-soap.json` and `evidence-trace.json` for the others) as the artifact
`release-<version>` for 90 days. For a public repository, npm
[generates a provenance statement](https://docs.npmjs.com/trusted-publishers) when a
version comes from trusted publishing. The first version, published by hand, has none:
this artifact is the record of what was released.

#### The switch of the npm releases

A pushed tag builds and verifies its commit, and sends nothing to npm, unless the
repository variable `NPM_RELEASES` is `enabled`. It is since
2026-12-27. To go back to GitHub only, delete it:

```sh
gh variable delete NPM_RELEASES
```

The tag `v0.0.1-alpha.4` carries an older workflow, which stages without asking.
Do not run that workflow again on it, and do not move the tag.

#### Every npm release after the first

1. Merge the release pull request (the version in every
   `package.json` file of `packages/`, the peer range of the SOAP and trace packages and `bun.lock`, CHANGELOG), and push the tag `v0.0.1-alpha.N` of its commit
   on `main`. `scripts/check-release-tag.mjs` refuses a tag that is not the
   prerelease of every manifest.
2. The workflow stages the tarballs, the SDK first, with `npm stage publish` under `next`,
   through trusted publishing: no token.
3. Check each staged tarball against its evidence, then approve it with 2FA, the SDK
   first, since the others have it as a peer:

   ```sh
   npm stage list @open-ocpp-stack/ocpp-ts        # then ocpp-ts-soap and ocpp-ts-trace
   npm stage download <stage-id>   # its sha512 must be the evidence's integrity
   npm stage approve <stage-id>    # or reject it: npm stage reject <stage-id>
   ```

The approval does not move `latest`, which `npm install` takes without a tag. The owner
decides when to move it, by hand and with 2FA, for every package:

```sh
npm dist-tag add @open-ocpp-stack/ocpp-ts@0.0.1-alpha.N latest
npm dist-tag add @open-ocpp-stack/ocpp-ts-soap@0.0.1-alpha.N latest
npm dist-tag add @open-ocpp-stack/ocpp-ts-trace@0.0.1-alpha.N latest
```

A version that is staged but not approved is not on npm: a second run of the
same tag stages it again, the SDK's too when only the SOAP one failed. Reject the
stale one.

#### The first version of another package

`@open-ocpp-stack/ocpp-ts-trace` is not on npm yet, so the workflow cannot stage it. Its first
version is published by hand, before the tag of that release:

1. Merge the release pull request, and run the workflow by hand on `main`.
2. Check the `sha512` of the trace tarball against `evidence-trace.json`, and publish that file from an
   npm account with 2FA:
   `npm publish open-ocpp-stack-ocpp-ts-trace-0.0.1-alpha.N.tgz --tag next --access public`.
3. Push the tag of the same commit. The workflow stages the SDK and the SOAP package, and
   passes for the trace package only if npm serves the bytes it rebuilds.
4. When the next release is ready, add the trusted publisher of the package, as in step 5 below.

#### The first npm release (bootstrap)

npm configures a trusted publisher only for a package that exists, and a
trusted publisher that has not published within 48 hours of being added
expires. So the first version was published by hand, from a tarball that the
workflow built, and the trusted publisher was added only with the next release,
`0.0.1-alpha.7`, the first version staged by the workflow (step 5 below). Both
packages have required 2FA and disallowed tokens since that release.

The first version on npm is `0.0.1-alpha.6`, published on 2026-12-27 (owner's decision).
npm also gave it the dist-tag `latest`, as the only version of each package. A
later version staged under `next` does not move `latest`: the owner moved it by hand to
`0.0.1-alpha.8` on 2026-12-28, for both packages. No version was
to go to npm before the library had every function
that the simulator, the TCK and the gateway need to migrate to it (owner's decision,
2026-12-26), a condition on the functions and not on finished migrations: the
migration audit found five gaps, fixed in this version (#41, #461 to #464). `0.0.1-alpha.1` to `.4` are GitHub tags only and never
go to npm: `check-release-tag.mjs` refuses them, the manual run included.
`0.0.1-alpha.5` is the earliest version that the script accepts. An answer of the OCA on
the redistribution of the schemas is no longer a condition (owner's decision,
2026-12-26). The [notice](packages/sdk/provenance/NOTICE.md#redistribution) states
the known terms and what the project has not cleared.

1. Merge the release pull request of the first version. Do not tag it yet.
2. Run the workflow by hand on `main` (`gh workflow run release.yml --ref main`).
   A manual run builds and verifies, and sends nothing to npm.
3. Download its artifact, check that the `sha512` of each tarball is the
   integrity in its evidence, and publish those files, the SDK first, from an npm account with 2FA:

   ```sh
   npm publish open-ocpp-stack-ocpp-ts-0.0.1-alpha.N.tgz --tag next --access public
   npm publish open-ocpp-stack-ocpp-ts-soap-0.0.1-alpha.N.tgz --tag next --access public
   ```

4. Set the variable `NPM_RELEASES` to `enabled`, then push the tag
   `v0.0.1-alpha.N` of the commit that run built. The workflow finds
   both versions on npm, stages nothing, and passes only if npm serves the tarballs
   it rebuilds from the tag, byte for byte.
5. When the next release is ready, and not before (48 hours), add the trusted
   publisher in the settings of each package on npm (GitHub Actions, repository
   `open-ocpp-stack/ocpp-ts`, workflow `release.yml`, environment `npm`), then
   release it as above. Once its staged version is approved, set the package's
   publishing access on npm to require 2FA and disallow tokens: only the trusted
   publisher and a maintainer's 2FA can publish from then on.
