# Merge policy

How a change reaches `main`, what checks it, and what GitHub enforces.

## What is enforced today

The repository is public since 2026-12-27, and its ruleset `main` is active since that
day. Read back with the API on 2026-12-27, it has every rule of
[`.github/rulesets/main.json`](../.github/rulesets/main.json):

- no deletion, no force push and a linear history;
- a pull request with one approval, from someone else than the last pusher, dismissed
  by a push that changes the diff, and a squash merge only;
- the checks `sdk`, `title`, `workflow-lint` and `sast` of GitHub Actions, on a branch
  that is up to date.

**One difference with the file: it has a bypass.** The file has no bypass actor. The
active ruleset lets the repository role 2 (`maintain`) bypass it, always. #467 was
merged after the last change of the ruleset, without an approval and with its four
required checks red, so the rules do not stop a maintainer who merges their own pull
request. For the maintainers, the [interim policy](#interim-policy) is still a rule that
people follow.

Whether to remove the bypass depends on the review rule to settle with `shiv3`: without
it, the owner cannot merge a pull request that they pushed and reviewed alone.
[#109](https://github.com/open-ocpp-stack/ocpp-ts/issues/109) tracks that decision, and
the [tests of the rules](#test-it-on-a-scratch-branch), which nobody has run yet.

Before the ruleset, one force push of `main` happened on 2026-11-22 at 08:25 UTC
(`02ddb1b` to `d433c7c`, activity API). Another one, on 2026-11-24 (`fad9320` to
`7b54004`), is an exception that the owner decided: it gives the squash commits of
#114 to #118 the author address of their sign-off. No tree and no message changed.

## Interim policy

These are rules that people follow. While the ruleset has a bypass, **GitHub does not
enforce them on a maintainer.**

- Until the first distributable version, the owner (`juherr`) reviews every pull request, their own included, and gives the
  go-ahead for each merge. This is not an independent review. The owner decided it
  on 2026-11-24, after #115 to #118 were merged with the same go-ahead.
  The first distributable version is the first one on npm: a `0.0.1-alpha.N`
  prerelease under `next` counts (#338), and 0.1.0 is no longer the first.
  A release is approved on npm, with 2FA, because GitHub does not require a second
  person here yet
  ([Publishing a prerelease](../CONTRIBUTING.md#publishing-a-prerelease)).
- From that version on, the other maintainer reviews, and the author does not merge
  an unreviewed pull request. Confirm this rule with `shiv3` before it applies.
- A push after the review is reviewed too.
- Nobody pushes to `main`, rewrites it or deletes it.
- Merge by squash, with the title as the subject: see [Squash](#squash).

Before a merge, look at:

| What                                                                            | Expected                                                                                                                                                                    |
| ------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `sdk`, `title`, `workflow-lint`, `sast`                                         | green on the head commit. All four are there: a missing check is not a green one                                                                                            |
| the branch                                                                      | up to date with `main`                                                                                                                                                      |
| `dependency-scan`                                                               | read it. It is not required, because its verdict [changes without a change of code](security-checks.md#checks); the [times](security-checks.md#times) of the triage apply   |
| `normative-sources`, `derived-schemas`, `reference-interop`                     | green when they ran. [`deep.yml`](../.github/workflows/deep.yml) runs when its paths change; otherwise run it by hand for a change of the codec, the session or the schemas |
| `sdk-interop`                                                                   | green when it ran. [`interop.yml`](../.github/workflows/interop.yml) runs when one of its paths changes, listed in [Triggers](interop/README.md#triggers)                   |
| `.github/`, `.semgrep/`, `scripts/`, `*.toml`, `vite.config.ts`, `package.json` | read every change: a pull request runs its own version of the checks                                                                                                        |
| the last commit message                                                         | no [instruction to skip the workflows](#skip-instructions): with one, GitHub runs none, so the checks are missing instead of red                                            |

## Title

The title of a pull request becomes the subject of its squash commit, so the job
`title` requires a
[Conventional Commits](https://www.conventionalcommits.org/en/v1.0.0/) header. It
also refuses a [skip instruction](#skip-instructions).

- It runs when a pull request is opened, edited, pushed to (`synchronize`) or
  reopened. An edited title runs this job again, and no other. An edit of the
  description runs it too.
- Write the title without its number: GitHub appends ` (#n)`. The length is free.
- To check a corrected title, do not re-run an old run: a re-run uses
  [the commit and the ref](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/re-run-workflows-and-jobs)
  of its run, and probably its old title (the page does not say; not verified). The
  edit itself starts a new run.

## Skip instructions

GitHub [runs no workflow](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/skip-workflow-runs)
on `push` or `pull_request` when the message of the pushed commit, or of the head
commit of the pull request, has one of these: `[skip ci]`, `[ci skip]`, `[no ci]`,
`[skip actions]`, `[actions skip]`, or the trailer `skip-checks: true`. A squash
would bring them to `main`, so they are refused in the title of a pull request (the
job `title`) and in the whole message of each of its commits (`sdk`).

This is stricter than that page, as project policy. The page does not say whether
the case matters: every case is refused. It wants the trailer at the end: a line
that is the trailer is refused wherever it is, because a squash puts the messages
one after the other. To name an instruction in a message, leave out its brackets or
write the trailer inside a sentence.

What nothing checks:

- the final message of the squash, which the dialog lets you edit;
- a head commit that carries an instruction. GitHub then runs no workflow, so
  neither `title` nor `sdk` can refuse it. The signal is the missing checks.

## Squash

Measured on 2026-12-27: the settings of the repository still allow merge commits,
squash merges and rebase merges. The ruleset allows only a squash on `main`, except
through its bypass. The default subject is `COMMIT_OR_PR_TITLE`, so a pull request of one
commit lands the subject of that commit and not its title. The default message is
`COMMIT_MESSAGES`.

The intended settings, **not applied yet**, for an administrator to apply
([#109](https://github.com/open-ocpp-stack/ocpp-ts/issues/109)):

```sh
gh api --method PATCH repos/open-ocpp-stack/ocpp-ts \
  -F allow_squash_merge=true -F allow_merge_commit=false -F allow_rebase_merge=false \
  -f squash_merge_commit_title=PR_TITLE -f squash_merge_commit_message=COMMIT_MESSAGES
```

The message has to stay `COMMIT_MESSAGES`: it carries the `Signed-off-by` of the
commits. With `PR_BODY` or `BLANK`, the sign-off check of the push would be red
after each merge.

Until then, choose "Squash and merge" and write the title and ` (#n)` as the
subject. Always, read the message before you confirm:

- The [dialog lets you edit it](https://docs.github.com/en/pull-requests/reference/pull-request-merges),
  and no ruleset of this plan or of Team checks it:
  [rules on the commit messages](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/available-rules-for-rulesets)
  need an Enterprise plan. The commits were checked, the final message was not.
- The `Signed-off-by` of the author is in the last paragraph, with any
  `Co-authored-by` line.
- It holds no [skip instruction](#skip-instructions): the push check would not run.
  Those of the title and of the commits were refused, but not one added here.
- The author email of the squash commit has to be the one of the sign-off. It can be
  another address of the author's GitHub account, and the push check is then red
  after the merge. Measured on 2026-11-24 with `check-push.sh`: the squash commit
  of #114 (`a4282c0`, before the rewrite of that day) fails, because its author
  email is not the one of the commits of the pull request and of their sign-off. Those of #99 to #103, by the same
  person, pass.
  - In the dialog, choose the email. GitHub
    [shows the choice](https://docs.github.com/en/pull-requests/how-tos/merge-and-close-pull-requests/merging-a-pull-request)
    for a squash only to the author of the pull request, when their account has
    more than one email, and lists the verified ones.
  - Or run `gh pr merge <n> --squash --author-email <sign-off email>`, with the
    subject and the message of this section.
  - Not measured: the email when someone merges the pull request of another
    maintainer.

## Push check

The last step of `sdk` on a push to `main`,
[`check-push.sh`](../.github/check-push.sh), checks the sign-offs, the headers and
the [skip instructions](#skip-instructions) of the pushed commits. It detects after
the merge and blocks nothing: `main` already holds the commits.

It is red too, without a verdict on the commits, when it cannot tell which ones
were pushed: the push has no previous commit (GitHub sends zeros), the previous
commit is not in the clone or is not an ancestor of the new one (both as after a
force push), the range is empty, the pushed commit does not exist, or Git could
not compare them. Then find the right base and run it by hand.

Do not rewrite `main` to repair a red push check:

1. Say what is wrong on the pull request that was merged, and in the next one.
2. If a sign-off is missing, get it from the author in writing on that pull
   request.
3. If a subject is wrong, correct what reads it, such as the changelog.

## Bypass, force push, deletion and review

| Subject                     | Interim rule                                     | Ruleset of the file                                                                                                                                                                                                              |
| --------------------------- | ------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| bypass                      | none                                             | no bypass actor: an administrator who can bypass is not stopped by the mistake that the rules are for                                                                                                                            |
| force push, deletion        | never on `main`                                  | refused, for administrators too                                                                                                                                                                                                  |
| direct push                 | never on `main`                                  | refused: a pull request is required                                                                                                                                                                                              |
| approval                    | the owner, until the first distributable version | one, from someone else than the last pusher; a push that changes the diff dismisses it                                                                                                                                           |
| merge method                | squash                                           | squash only, and a linear history                                                                                                                                                                                                |
| code owners, review threads | none                                             | not required: there is no `CODEOWNERS` file, and with two maintainers the reviewer can withhold the approval                                                                                                                     |
| renaming `main`             | agree on it first                                | [refused without a bypass](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/available-rules-for-rulesets#block-force-pushes): disable the ruleset, rename, enable it |

The last column is what `.github/rulesets/main.json` says. The active ruleset differs by
its [bypass](#what-is-enforced-today).

What the ruleset does not do:

- Owners and administrators can still edit, disable or delete it. GitHub documents
  a [history](https://docs.github.com/en/enterprise-cloud@latest/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/managing-rulesets-for-a-repository#using-ruleset-history)
  of the changes for Enterprise Cloud only: do not count on a trace, read the
  ruleset back.
- It requires an approval from someone else than the last pusher, so it blocks the
  pull requests that the owner pushes and reviews alone, except through the bypass.
  Settle the review rule with `shiv3` before you remove the bypass.
- With two maintainers, an absent one blocks every merge. That is the price of an
  independent review. A merge without it starts with a visible decision to disable
  the ruleset, recorded on the pull request.
- A reviewer who pushes to the branch cannot give the approval. The author pushes
  again, for example the rebase on `main`, and the reviewer approves that.
- It cannot see whether a pull request weakened the checks that it passed. Only
  the review can.
- It accepts an `sdk` that passed on another base, when the branch is up to date
  with `main`: see [Stacked pull requests](#stacked-pull-requests).

GitHub requires one more approval for a pull request that Copilot opens without
attribution to a person. It is a
[default of rulesets](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/available-rules-for-rulesets#additional-approval-for-unattributed-copilot-pull-requests),
left as is.

## Required checks

A required check is named after its job: `sdk`, not `CI / sdk`. On 2026-11-24 the
check runs of a pull request of this repository were named that way and came from
the GitHub Actions app, 15368. The names of `title`, `workflow-lint`, `dependency-scan`
and `sast` were compared on 2026-12-27, on #468 and #469.

`success`, `skipped` and `neutral`
[all pass](https://docs.github.com/en/pull-requests/how-tos/merge-and-close-pull-requests/troubleshooting-required-status-checks),
which leaves two traps:

- A workflow skipped by a path filter, a branch filter or a commit message leaves
  its checks pending, and a required one would block the merge for ever. No job of
  a workflow with a path filter, `deep.yml` or `interop.yml` (`sdk-interop`), is
  ever required.
- A job skipped by a job-level `if:` reports a success, and one skipped by a failed
  `needs` may not block. No required job has either.

[`scripts/ruleset.test.mjs`](../scripts/ruleset.test.mjs) refuses both, and any
required check that is not exactly one job. A new or renamed job changes
`.github/rulesets/main.json` in the same pull request, and the ruleset is applied
again after the merge.

## Forks and Dependabot

Anyone can fork a public repository. The checks use no secret, and GitHub gives none to
the workflows of a pull request from a fork. By default, a maintainer
[approves the runs](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/enabling-features-for-your-repository/managing-github-actions-settings-for-a-repository)
of a first-time contributor: read the changes of `.github/` and `scripts/` first, since
a pull request runs its own version of them.

Dependabot pull requests get the same checks, without any secret, and the same
review.
[`dependabot.yml`](../.github/dependabot.yml) gives them a conventional prefix, and
`check-dco.sh` accepts the sign-off of Dependabot, which signs with another address
than the one it commits with. Someone who pushes to such a pull request signs their
own commits.

## Stacked pull requests

The ruleset targets `main` only. A pull request based on another branch runs the
checks, because no branch filter limits them, but nothing gates it until its
base is `main`.

1. Merge from the bottom to the top, each one into `main`. Never merge a pull
   request into the branch below it: the review and the checks of `main` would not
   apply to it.
2. After a merge, check that the base of the next one is `main`. The change of base
   runs `title` only: the other checks are those of the old base. Rebase it without
   the commits that were squashed, and push:
   `git rebase --onto origin/main <last commit of the branch below>`. Do not use
   the merge commit of "Update branch": the checks cover every commit of the pull
   request, and that one has neither a sign-off nor a conventional header.
3. The push runs the checks again. The ruleset requires the up-to-date branch, and drops
   an approval whose diff changed.

After any change of base, `sdk` keeps its result for the old base: its sign-off,
commit and patch-coverage checks did not see the commits between the new base and
the old one. Verified locally with an unsigned commit on the lower branch: the
sign-off check passes on the range from the lower branch to the top, and fails on
the one from `main`. The up-to-date rule does not help when the branch already
holds `main`, for example after the lower pull request was closed and not merged.
So push a rebase. When there is nothing to rebase, close and reopen the pull
request: `reopened`
[runs its workflows again](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#pull_request),
with the new base. Not tested on a pull request of this repository: check that
`sdk` ran after the change.
[#120](https://github.com/open-ocpp-stack/ocpp-ts/issues/120) tracks the commit
checks on a change of base.

## Apply the ruleset

`.github/rulesets/main.json` is the body of the
[request that creates a ruleset](https://docs.github.com/en/rest/repos/rules#create-a-repository-ruleset).
The ruleset `main` (id 30623493) exists since 2026-12-27, with a
[bypass](#what-is-enforced-today) that the file does not have. The tests below have not
been run.

### Test it on a scratch branch

These tests try to break the rules, so they never target `main`. Push the branch
before the ruleset exists, because the rules also apply to its creation.

```sh
copy=$(mktemp)
git fetch origin
git push origin origin/main:refs/heads/ruleset-test
jq '.name = "test" | .conditions.ref_name.include = ["refs/heads/ruleset-test"]' \
  .github/rulesets/main.json > "$copy"
id=$(gh api --method POST repos/open-ocpp-stack/ocpp-ts/rulesets \
  --input "$copy" --jq .id)
echo "$id"
```

Then, as an administrator:

| Try on `ruleset-test`                                                      | Expected                                |
| -------------------------------------------------------------------------- | --------------------------------------- |
| push a commit directly                                                     | refused                                 |
| force push an older commit of `main`                                       | refused                                 |
| delete the branch                                                          | refused                                 |
| a pull request with a failing test, approved: merge it, `--admin` included | refused                                 |
| a green pull request without an approval: merge it, `--admin` included     | refused                                 |
| the author approves their own pull request                                 | refused                                 |
| the reviewer pushes a commit, then approves                                | refused: the last pusher does not count |
| an approved pull request gets a new commit                                 | the approval is dismissed               |
| a pull request with the title `Update the SDK`                             | `title` is red and blocks               |
| a pull request that is behind its base                                     | blocked until it is rebased             |
| a green and approved pull request: merge commit, then rebase merge         | both refused                            |
| the same: squash merge                                                     | merged                                  |
| a pull request outside the paths of `deep.yml` and `interop.yml`           | no check stays pending                  |

Several rules can refuse the same push. To see the force push and the deletion
refused by their own rules, keep only these two in the test ruleset, in the same
shell, and try again:

```sh
jq '.rules |= map(select(.type == "deletion" or .type == "non_fast_forward"))' \
  "$copy" > "$copy-narrow"
gh api --method PUT "repos/open-ocpp-stack/ocpp-ts/rulesets/$id" \
  --input "$copy-narrow"
```

Delete the test ruleset first
(`gh api --method DELETE "repos/open-ocpp-stack/ocpp-ts/rulesets/$id"`), then the
branch, and the pull requests that are left.

### Apply it to main

To remove the bypass, apply the file to the existing ruleset with the `PUT` request at
the end of this section. The steps below create the ruleset from nothing.

1. Compare the names and the app of the checks of a recent pull request with the
   file:
   `gh api repos/open-ocpp-stack/ocpp-ts/commits/<head>/check-runs --jq '.check_runs[] | [.name, .app.id] | @tsv'`.
2. Create it:

   ```sh
   gh api --method POST repos/open-ocpp-stack/ocpp-ts/rulesets --input .github/rulesets/main.json
   ```

3. Read it back, and compare it with the file:

   ```sh
   gh api repos/open-ocpp-stack/ocpp-ts/rulesets
   gh api repos/open-ocpp-stack/ocpp-ts/rulesets/<id>
   gh api repos/open-ocpp-stack/ocpp-ts/rules/branches/main
   ```

4. Record the results of the tests on
   [#109](https://github.com/open-ocpp-stack/ocpp-ts/issues/109), and update
   [what is enforced today](#what-is-enforced-today).

To change it later, merge the change of the file, then
`gh api --method PUT repos/open-ocpp-stack/ocpp-ts/rulesets/<id> --input .github/rulesets/main.json`
and read it back.
