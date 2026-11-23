# Contributing

Sign off each commit with `git commit --signoff` to certify the
[Developer Certificate of Origin 1.1](https://developercertificate.org/).
Use the same name and email in the sign-off and commit author fields. CI checks
each commit introduced by a pull request. The only exception is Dependabot,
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

CI checks commit headers and the separator before the body or footers. When
squashing, use a Conventional Commit header for the resulting commit.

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
queued version bumps, including to the private alpha SDK. The root changelog
is maintained by hand in Keep a Changelog format. Update it in the release
change alongside the version bump. npm publication is tracked by #41.
