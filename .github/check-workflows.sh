#!/usr/bin/env bash
# Lint .github with actionlint and zizmor. --online adds the zizmor audits that
# query the GitHub API and need GH_TOKEN.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."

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

# Naming the tools takes their versions from mise.security.toml and keeps mise
# from also installing Node.js and Bun from mise.toml.
export MISE_ENV=security
run() {
  mise exec aqua:rhysd/actionlint aqua:zizmorcore/zizmor -- "$@"
}

run actionlint --version
run zizmor --version
# actionlint checks `run:` scripts with the shellcheck it finds, and skips them
# without one.
run shellcheck --version || printf 'shellcheck not found: run: scripts are not checked\n'

# Each linter must report a known injection before its silence on .github counts.
fixture=scripts/fixtures/workflow-lint/template-injection.yml
expect_finding() {
  local tool=$1 filter=$2 report=$3
  if ! jq -e "$filter" <<< "$report" > /dev/null; then
    printf '%s did not report the injection in %s:\n%s\n' "$tool" "$fixture" "$report" >&2
    exit 1
  fi
}
report=$(run actionlint -format '{{json .}}' "$fixture" || true)
# The kind also covers type errors in expressions, hence the message.
expect_finding actionlint \
  'any(.[]; .kind == "expression" and (.message | contains("potentially untrusted")))' "$report"
report=$(run zizmor --offline --quiet --strict-collection --format json "$fixture" || true)
expect_finding zizmor 'any(.[]; .ident == "template-injection")' "$report"

run actionlint
run zizmor "${zizmor_args[@]}" .github
