#!/usr/bin/env bash
set -euo pipefail

if [[ $# != 1 ]]; then
  echo "Usage: bash docs/interop/run-ocpp16j.sh NEW_OUTPUT_DIRECTORY" >&2
  exit 2
fi

pins="$(dirname "$0")/pins.json"
station_image=$(jq -er '.images.mobilityhouse' "$pins")
csms_image=$(jq -er '.images.lorenzodonini' "$pins")
output=$1
mkdir "$output"

network=
station=
csms=

collect() {
  local container=$1
  local role=$2
  docker stop -t 5 "$container" >/dev/null
  docker logs "$container" >"$output/$role.jsonl" 2>"$output/$role.stderr.log"
}

cleanup() {
  local status=$?
  if [[ -n $station ]]; then
    [[ -s $output/station.jsonl ]] || collect "$station" station
    docker rm -f "$station" >/dev/null
  fi
  if [[ -n $csms ]]; then
    [[ -s $output/csms.jsonl ]] || collect "$csms" csms
    docker rm -f "$csms" >/dev/null
  fi
  if [[ -n $network ]]; then
    docker network rm "$network" >/dev/null
  fi
  if [[ $status != 0 ]]; then
    printf 'Experiment failed (exit %s). See %s for captured output.\n' "$status" "$output" >&2
  fi
}

wait_ready() {
  local container=$1
  local attempt
  for (( attempt = 0; attempt < 60; attempt++ )); do
    if docker exec "$container" test -f /run/ocpp-interop/ready 2>/dev/null; then
      return 0
    fi
    if [[ $(docker inspect --format '{{.State.Running}}' "$container") != true ]]; then
      break
    fi
    sleep 0.25
  done
  echo "Adapter failed to become ready: $container" >&2
  return 1
}

trap 'set +e; cleanup' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

docker version --format '{{json .Server}}' |
  jq '{dockerEngine: .Version, os: .Os, architecture: .Arch}' >"$output/environment.json"

docker pull "$station_image"
docker pull "$csms_image"
docker run --rm --network none "$station_image" print-fixture --version 1.6 >"$output/fixture.json"
station_id=$(jq -er '.stations[0].id' "$output/fixture.json")
boot_payload=$(jq -ce '.samples.boot.payload' "$output/fixture.json")

network=$(docker network create --internal "ocpp-m0-interop-$$")
csms=$(docker run -d --network "$network" --network-alias csms "$csms_image" \
  server --version 1.6 --security-profile 0)
wait_ready "$csms"
station=$(docker run -d --network "$network" "$station_image" \
  client run --version 1.6 --url ws://csms:9000/ocpp --station "$station_id" --security-profile 0)
wait_ready "$station"

docker exec "$station" ocpp-interop call BootNotification --payload "$boot_payload" \
  >"$output/boot-notification.json"
docker exec "$csms" ocpp-interop call --station "$station_id" Reset --payload '{"type":"Soft"}' \
  >"$output/reset.json"

# Check semantic results and peer-side events from the same connection.
collect "$station" station
collect "$csms" csms
jq -e '.ok and .version == "1.6" and .operation == "BootNotification" and
  .response.status == "Accepted"' "$output/boot-notification.json" >/dev/null
jq -e '.ok and .version == "1.6" and .operation == "Reset" and
  .response.status == "Accepted"' "$output/reset.json" >/dev/null
reset_id=$(jq -er '.messageId' "$output/reset.json")
boot_id=$(jq -er '.messageId' "$output/boot-notification.json")
jq -se --arg station "$station_id" --arg id "$reset_id" '
  any(.[]; .event == "connection-opened" and .subprotocol == "ocpp1.6" and .station == $station)
  and any(.[]; .event == "call-received" and .action == "Reset" and .station == $station and .messageId == $id)
' "$output/station.jsonl" >/dev/null
jq -se --arg station "$station_id" --arg id "$boot_id" '
  any(.[]; .event == "call-received" and .action == "BootNotification" and .station == $station and .messageId == $id)
' "$output/csms.jsonl" >/dev/null

echo "BootNotification and Reset accepted. Evidence: $output"
