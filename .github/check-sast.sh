#!/usr/bin/env bash
# Scan packages/sdk/src and scripts with semgrep and the rules of .semgrep. The
# image is pulled, then runs without network: no code or metric is sent.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."

image=semgrep/semgrep:1.186.0@sha256:6e1b04340e60e910fbb4ddbf3c857ab0918f064417ad5ac530014ccb3cf8c8f1
sources='\.([cm]?[jt]s|[jt]sx)$'

fail() {
  printf '%s\n' "$@" >&2
  exit 1
}

scratch=$(mktemp -d "${RUNNER_TEMP:-${TMPDIR:-/tmp}}/ocpp-ts-sast.XXXXXX")
trap 'rm -rf "$scratch"' EXIT
report=$scratch/report.json
log=$scratch/semgrep.log

# Run semgrep on a directory, mounted read-only as the working directory.
semgrep() {
  local directory=$1
  shift
  docker run --rm --pull never --network none --volume "$directory:/src:ro" "$image" \
    semgrep scan --metrics off --disable-version-check --json "$@" > "$report" 2> "$log"
}

# Scan the targets with the rules of one directory and check the exit code.
scan() {
  local expected=$1 rules=$2 status=0 targets known errors
  shift 2
  # Files given by name are scanned whatever .gitignore, .semgrepignore and the
  # default exclusions say, .mts and .cts ones with --scan-unknown-extensions.
  # A finding has no inline exemption: a false positive is a rule to narrow.
  semgrep "$PWD" --config "$rules" --no-rewrite-rule-ids --error --disable-nosem \
    --scan-unknown-extensions --max-target-bytes 0 --timeout 60 "$@" || status=$?
  if [[ $status -eq 1 && $expected -eq 0 ]]; then
    jq -r '.results[] | "\(.path):\(.start.line): \(.check_id): \(.extra.message)"' "$report" >&2
  fi
  # Semgrep also exits 0 on files that it cannot parse or that take too long. It
  # does not know `export type *`, with or without `as <name>`: it skips the word
  # `type` and reads the rest.
  known=$({ grep -HnE '^export type \* (as [A-Za-z_$][A-Za-z0-9_$]* )?from "[^"]+";$' -- "$@" || true; } |
    jq -Rnc '[inputs | capture("^(?<path>.*):(?<line>[0-9]+):export ") | "\(.path):\(.line)"]')
  errors=$(jq -r --argjson known "$known" '.errors[] | select(
    (.type | type) != "array" or .type[0] != "PartialParsing" or .type[1] == [] or any(.type[1][];
      .start.line != .end.line or .start.col != 8 or .end.col != 12
      or ("\(.path):\(.start.line)" as $place | $known | index($place)) == null)
    ) | "\(.path): \(.message)"' "$report") || fail 'No semgrep report' "$(cat "$log")"
  [[ -z $errors ]] || fail "semgrep reported errors with $rules:" "$errors"
  [[ $status -eq $expected ]] ||
    fail "semgrep exited with $status with $rules, expected $expected" "$(tail -n 5 "$log")"
  targets=$(jq -nc '$ARGS.positional' --args "$@")
  jq -e --argjson targets "$targets" '(.paths.scanned | sort) == ($targets | sort)' \
    "$report" > /dev/null ||
    fail "semgrep did not scan these files with $rules:" \
      "$(jq -r --argjson targets "$targets" '($targets - .paths.scanned)[]' "$report")"
}

# The files of a directory to scan, without those that git ignores.
list() {
  local path
  targets=()
  while IFS= read -r -d '' path; do
    if [[ $path =~ $sources ]]; then
      targets+=("$path")
    fi
  done < <(git ls-files -z --cached --others --exclude-standard -- "$@")
  [[ ${#targets[@]} -gt 0 ]] || fail "No source file in $*"
}

# A third directory of rules would be tested, but scan nothing.
[[ $(printf '%s ' .semgrep/*) == '.semgrep/common .semgrep/sdk ' ]] ||
  fail '.semgrep must hold common and sdk only'
docker pull --quiet "$image"

# Each rule must match its fixtures, under every extension, before its silence counts.
cp -R .semgrep "$scratch/rules"
extensions=(ts mts cts mjs js cjs)
for fixture in "$scratch"/rules/*/*.ts; do
  for extension in "${extensions[@]:1}"; do
    cp "$fixture" "${fixture%.ts}.$extension"
  done
done
status=0
semgrep "$scratch/rules" --test --config /src /src || status=$?
# Semgrep also exits 0 on an invalid rule and on a rule without a fixture.
ids=$(sed -n 's/^ *- id: *//p' .semgrep/*/*.yml | jq -Rnc '[inputs] | sort')
jq -e --argjson ids "$ids" --arg extensions "${extensions[*]}" '
  .config_missing_tests == [] and .config_with_errors == []
  and ([.results[].checks | keys[]] | sort) == $ids
  and all(.results[].checks[]; .passed and ((.matches | to_entries) as $files
    | all($extensions / " " | .[]; ".\(.)" as $extension
      | any($files[]; (.key | endswith($extension)) and .value.expected_lines != []))))
' "$report" > /dev/null && [[ $status -eq 0 ]] ||
  fail "The rules $ids do not match their fixtures (exit $status):" \
    "$(jq -r --argjson ids "$ids" '($ids - [.results[].checks | keys[]]
        | .[] | "\(.): no ruleid: line"),
      (.config_missing_tests[] | "\(.): no fixture"),
      (.config_with_errors[] | "\(.filename): \(.error | split("\n") | last)"),
      (.results[].checks | to_entries[] | .key as $id | .value | select(.passed | not)
        | (.matches // {} | to_entries[]
          | select(.value.expected_lines != .value.reported_lines) | "\($id): \(.key): missed lines \(
          .value.expected_lines - .value.reported_lines), unexpected lines \(
          .value.reported_lines - .value.expected_lines)"),
          (.errors[] | "\($id): \(.message)"))' "$report")" "$(tail -n 5 "$log")"
for id in $(jq -r '.[]' <<< "$ids"); do
  grep -qx "// ok: $id" .semgrep/*/*.ts || fail "No ok: line for $id in .semgrep"
done

# The options of the real scan must report the same lines, exempted inline or not.
for rules in common sdk; do
  mkdir -p "$scratch/known/$rules"
  for file in "$scratch/rules/$rules"/*; do
    {
      [[ $file != *ts ]] || printf 'export type * from "./types.js";\nexport type * as types from "./types.js";\n'
      sed 's#// ruleid:#// nosemgrep:#' "$file"
    } > "$scratch/known/$rules/${file##*/}"
  done
  pushd "$scratch/known" > /dev/null
  scan 1 "$rules" "$rules"/*[jt]s
  popd > /dev/null
  expected=$(cat "$scratch/known/$rules"/*[jt]s | grep -c '// nosemgrep: ')
  found=$(jq '[.results[] | [.check_id, .path, .start.line]] | unique | length' "$report")
  [[ $found -eq $expected ]] ||
    fail "The scan of the $rules fixtures reported $found findings, expected $expected"
done

list packages/sdk/src scripts
scan 0 .semgrep/common "${targets[@]}"
printf 'packages/sdk/src and scripts: %s files, no finding\n' "${#targets[@]}"
list packages/sdk/src
scan 0 .semgrep/sdk "${targets[@]}"
printf 'packages/sdk/src: %s files, no finding\n' "${#targets[@]}"
