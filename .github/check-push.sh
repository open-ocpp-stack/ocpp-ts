#!/usr/bin/env bash
# Check the sign-offs and the messages of the commits of a push, from the commit
# before it to the pushed one. A range that is not those commits is an error:
# the checks would pass over the commits that it leaves out.
set -euo pipefail

directory=$(dirname "${BASH_SOURCE[0]}")

unusable() {
  printf 'Cannot check this push: %s.\n' "$1" >&2
  printf 'Find the right base, then check the commits by hand: bash %s <base> <head>\n' "$0" >&2
  exit 1
}

commit() {
  git rev-parse --verify --quiet --end-of-options "$1^{commit}"
}

if [[ $# -ne 2 ]]; then
  printf 'Usage: %s <before> <after>\n' "$0" >&2
  exit 1
fi
after=$(commit "$2") || unusable "the pushed commit ($2) is not a commit"
# GitHub sends zeros for the first push of a branch.
[[ ! $1 =~ ^0*$ ]] || unusable 'it has no previous commit, as the first push of a branch'
before=$(commit "$1") ||
  unusable "the previous commit ($1) is not a commit of this clone, as after a force push"
[[ $before != "$after" ]] || unusable "the range is empty, it starts and ends at $after"
status=0
git merge-base --is-ancestor "$before" "$after" || status=$?
[[ $status -ne 1 ]] ||
  unusable "the previous commit ($before) is not an ancestor of $after, as after a force push"
[[ $status -eq 0 ]] || unusable "git could not compare $before with $after"

bash "$directory/check-dco.sh" "$before" "$after" || status=1
bash "$directory/check-commits.sh" "$before" "$after" || status=1
exit "$status"
