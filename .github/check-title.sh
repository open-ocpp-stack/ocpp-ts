#!/usr/bin/env bash
# Check that a pull request title can be the subject of a squash commit. GitHub
# appends the " (#number)" of that subject itself.
set -euo pipefail

# shellcheck source-path=SCRIPTDIR source=conventional-header.sh
source "$(dirname "${BASH_SOURCE[0]}")/conventional-header.sh"

if [[ $# -ne 1 ]]; then
  printf 'Usage: %s <title>\n' "$0" >&2
  exit 1
fi
# The header pattern also matches across lines.
if [[ $1 == *[$'\n\r']* ]]; then
  printf 'Invalid pull request title: it must be one line.\n' >&2
  exit 1
fi
if ! is_conventional_header "$1"; then
  printf 'Invalid pull request title (%s)\n' "$1" >&2
  printf 'Use "type(scope): description": the title becomes the subject of the squash commit.\n' >&2
  exit 1
fi
