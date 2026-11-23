#!/usr/bin/env bash
set -euo pipefail

# Dependabot signs off with another address than the one it commits with.
dependabot_author='dependabot[bot] <49699333+dependabot[bot]@users.noreply.github.com>'
dependabot_sign_off='dependabot[bot] <support@github.com>'

commits=$(git rev-list "$1..$2")
for commit in $commits; do
  author=$(git show -s --format='%an <%ae>' "$commit")
  expected=$author
  if [[ $author == "$dependabot_author" ]]; then
    expected=$dependabot_sign_off
  fi
  # A commit message has no patch part: a "---" line does not end it.
  trailers=$(git show -s --format='%B' "$commit" | git interpret-trailers --parse --no-divider)
  if ! grep -Fxiq "Signed-off-by: $expected" <<< "$trailers"; then
    printf 'Missing author sign-off for %s (%s)\n' "$commit" "$author" >&2
    exit 1
  fi
done
