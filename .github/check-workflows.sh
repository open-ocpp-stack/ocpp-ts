#!/usr/bin/env bash
# Lint .github with actionlint and zizmor. --online adds the zizmor audits that
# query the GitHub API and need GH_TOKEN.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."

fail() {
  printf '%s\n' "$@" >&2
  exit 1
}

# Without --strict-collection, zizmor skips a file it cannot parse and exits 0.
zizmor_args=(--strict-collection)
if [[ ${1-} == --online ]]; then
  # Without a token, zizmor runs its offline audits only and still exits 0.
  : "${GH_TOKEN:?--online needs GH_TOKEN}"
elif [[ $# -eq 0 ]]; then
  zizmor_args+=(--offline)
else
  printf 'Usage: %s [--online]\n' "$0" >&2
  exit 2
fi

# zizmor --no-ignores would also drop the ignore rules of .github/zizmor.yml,
# the one place for an ignore. The pattern is the one of zizmor 1.32.0.
status=0
ignores=$(grep -rnE '# zizmor: ignore\[' .github) || status=$?
[[ $status -eq 1 ]] || fail \
  'Inline zizmor ignores are refused: use .github/zizmor.yml, with the reason.' "$ignores"

# Naming the tools takes their versions from mise.security.toml and keeps mise
# from also installing Node.js and Bun from mise.toml.
export MISE_ENV=security
run() {
  mise exec aqua:rhysd/actionlint aqua:koalaman/shellcheck aqua:zizmorcore/zizmor -- "$@"
}

# actionlint checks `run:` scripts with the shellcheck of the PATH, and skips
# them without one. The verdicts of two versions differ.
shellcheck=$(run bash -c 'command -v shellcheck' || true)
pinned=$(mise where aqua:koalaman/shellcheck)
[[ $shellcheck == "$pinned"/* ]] || fail "Expected shellcheck from $pinned, found: $shellcheck"

# pyflakes is not pinned, and runs when the PATH has one: no script here needs it.
actionlint() {
  run actionlint -shellcheck "$shellcheck" -pyflakes= "$@"
}

run actionlint --version
run zizmor --version
"$shellcheck" --version

# Each linter must report its deliberate case before its silence on .github counts.
expect_finding() {
  local tool=$1 finding=$2 fixture=$3 filter=$4 report=$5
  jq -e "$filter" <<< "$report" > /dev/null ||
    fail "$tool did not report the $finding in $fixture:" "$report"
}
fixtures=scripts/fixtures/workflow-lint
report=$(actionlint -format '{{json .}}' "$fixtures/template-injection.yml" || true)
# The kind also covers type errors in expressions, hence the message.
expect_finding actionlint injection "$fixtures/template-injection.yml" \
  'any(.[]; .kind == "expression" and (.message | contains("potentially untrusted")))' "$report"
report=$(actionlint -format '{{json .}}' "$fixtures/unquoted-variable.yml" || true)
expect_finding actionlint 'unquoted variable' "$fixtures/unquoted-variable.yml" \
  'any(.[]; .kind == "shellcheck" and (.message | contains("SC2086")))' "$report"
report=$(run zizmor --offline --quiet --strict-collection --format json \
  "$fixtures/template-injection.yml" || true)
expect_finding zizmor injection "$fixtures/template-injection.yml" \
  'any(.[]; .ident == "template-injection")' "$report"

actionlint
run zizmor "${zizmor_args[@]}" .github
