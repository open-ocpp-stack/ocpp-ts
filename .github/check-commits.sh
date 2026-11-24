#!/usr/bin/env bash
set -euo pipefail

# shellcheck source-path=SCRIPTDIR source=conventional-header.sh
source "$(dirname "${BASH_SOURCE[0]}")/conventional-header.sh"

commits=$(git rev-list "$1..$2")
for commit in $commits; do
  message=$(git show -s --format='%B' "$commit")
  subject=${message%%$'\n'*}
  remainder=${message#*$'\n'}
  if ! is_conventional_header "$subject" ||
    [[ $subject != "$message" && $remainder != $'\n'* ]]; then
    printf 'Invalid Conventional Commit %s (%s)\n' "$commit" "$subject" >&2
    printf 'Use "type(scope): description" and a blank line before any body or footers.\n' >&2
    exit 1
  fi
done
