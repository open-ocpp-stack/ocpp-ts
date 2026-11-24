#!/usr/bin/env bash
# Match the packages of bun.lock against the OSV database with osv-scanner. The
# whole npm database is downloaded, then read offline: no package name is sent.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."

# Naming the tool takes its version from mise.security.toml and keeps mise from
# also installing Node.js and Bun from mise.toml.
export MISE_ENV=security
# osv-scanner reads the dates of exemptions in the local time zone.
export TZ=UTC

fail() {
  printf '%s\n' "$@" >&2
  exit 1
}

python3 -B -m unittest discover -s scripts -p 'test_check_osv_exemptions.py'
python3 -B scripts/check_osv_exemptions.py osv-scanner.toml

scratch=$(mktemp -d "${RUNNER_TEMP:-${TMPDIR:-/tmp}}/ocpp-ts-osv.XXXXXX")
trap 'rm -rf "$scratch"' EXIT
export OSV_SCANNER_LOCAL_DB_CACHE_DIRECTORY=$scratch
report=$scratch/report.json

# Scan one lockfile in the bun.lock format and check the exit code: without a
# database, osv-scanner still writes a report free of findings and exits 127.
scan() {
  local expected=$1 config=$2 lockfile=$3 status=0
  shift 3
  # --config replaces any osv-scanner.toml next to the lockfile. --all-packages
  # lists the packages without findings, to count them.
  mise exec aqua:google/osv-scanner -- osv-scanner scan source --offline "$@" \
    --config "$config" --all-packages --all-vulns --format json \
    --lockfile "bun.lock:$lockfile" > "$report" || status=$?
  if [[ $status -eq 1 && $expected -eq 0 ]]; then
    jq -r '.results[].packages[] | .package as $package | .vulnerabilities[]?
      | "\($package.name)@\($package.version): \(.id) \(.summary // "")"' "$report" >&2
  fi
  [[ $status -eq $expected ]] ||
    fail "osv-scanner exited with $status on $lockfile, expected $expected"
}

ids() {
  jq -c '[.results[].packages[].vulnerabilities[]?.id] | unique' "$report"
}

mise exec aqua:google/osv-scanner -- osv-scanner --version

# The database must report known advisories before its silence on bun.lock counts.
# --offline leaves the download of the database as the only use of the network.
fixtures=scripts/fixtures/dependency-scan
exempted=GHSA-35jh-r3h4-6jhm
expired=GHSA-p6mc-m468-83gw
scan 1 /dev/null "$fixtures/vulnerable-packages.jsonc" --download-offline-databases
found=$(ids)
for id in "$exempted" "$expired"; do
  jq -e --arg id "$id" 'index($id) != null' <<< "$found" > /dev/null ||
    fail "osv-scanner did not report $id in $fixtures/vulnerable-packages.jsonc: $found"
done
# osv-scanner skips an advisory that it cannot read.
unzip -tqq "$scratch/osv-scalibr/npm/all.zip"

# An exemption hides its advisory only, and an expired one hides nothing.
scan 1 "$fixtures/exemptions.toml" "$fixtures/vulnerable-packages.jsonc"
remaining=$(ids)
jq -en --arg id "$exempted" --argjson found "$found" --argjson remaining "$remaining" \
  '$remaining == $found - [$id]' > /dev/null ||
  fail "$fixtures/exemptions.toml must hide $exempted only, found $found then $remaining"

scan 0 osv-scanner.toml bun.lock
packages=$(jq '[.results[].packages[].package
  | select(.ecosystem == "npm" and .version != "")] | length' "$report")
[[ $packages -gt 0 ]] || fail 'osv-scanner matched no package of bun.lock'
printf 'bun.lock: %s packages, no finding\n' "$packages"
