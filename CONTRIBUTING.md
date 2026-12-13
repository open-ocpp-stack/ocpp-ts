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
  paragraph.

GitHub does not enforce these rules on this plan. The
[merge policy](docs/merge-policy.md) gives the details and the ruleset to apply.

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
that series, write the next `0.0.1-alpha.N` by hand in `packages/sdk/package.json`
afterwards, then refresh `bun.lock` with `bun install`. The root changelog
is maintained by hand in Keep a Changelog format. Update it in the release
change alongside the version bump.

### Publishing a prerelease

A `0.0.1-alpha.N` prerelease of the SDK goes to npm under the `next` dist-tag,
never `latest` (#338); the stable release is #41. After the release pull
request is merged, push the tag `v0.0.1-alpha.N` of its commit. The `Release`
workflow (`.github/workflows/release.yml`) refuses a tag that is not the
manifest's prerelease (`scripts/check-release-tag.mjs`), runs `check`, `test`,
`build` and `package:verify`, then publishes the tarball that `package:verify`
checked. It authenticates with npm trusted publishing, in the `npm`
environment, without a token. The repository is private, so npm records no
provenance statement. The SOAP package stays private and is never published.

npm configures a trusted publisher only for a package that exists. The first
prerelease is therefore published by hand, by an owner of the
`open-ocpp-stack` npm organization, from the verified tarball:

```sh
export OCPP_PACK_DIR="$(mktemp -d)"
mise exec -- bun run package:verify
npm publish "$OCPP_PACK_DIR/open-ocpp-stack-ocpp-ts-0.0.1-alpha.N.tgz" --tag next --access public
```

Then, in the package settings on npm, add the trusted publisher: GitHub
Actions, repository `open-ocpp-stack/ocpp-ts`, workflow `release.yml`,
environment `npm`.
