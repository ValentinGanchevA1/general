#!/usr/bin/env bash
# Run only against preloaded images on a local Docker Engine.
set -euo pipefail
umask 077
if [[ $# != 2 ]]; then
  echo 'Usage: bash run-local.sh <local-postgis-image> <local-node-bookworm-image>' >&2
  exit 2
fi
root="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)"
command -v docker >/dev/null || { echo 'Docker unavailable' >&2; exit 2; }
context="$(docker context show)"
endpoint="$(docker context inspect "$context" --format '{{.Endpoints.docker.Host}}')"
case "$endpoint" in unix://*|npipe://*) ;; *) echo 'Remote Docker context rejected' >&2; exit 2;; esac
# Reject an environment override that could redirect Docker to an external engine.
if [[ -n "${DOCKER_HOST:-}" || -n "${DOCKER_CONTEXT:-}" ]]; then
  echo 'Unset DOCKER_HOST and DOCKER_CONTEXT; select a local context explicitly.' >&2; exit 2
fi
pg_image="$(docker image inspect "$1" --format '{{.Id}}')"
node_image="$(docker image inspect "$2" --format '{{.Id}}')"
[[ "$pg_image" == sha256:* && "$node_image" == sha256:* ]]
echo "PostGIS image: $pg_image"
echo "Node image: $node_image"
runtime="$(mktemp -d)"
cid=''
cleanup() {
  if [[ -n "$cid" ]]; then docker rm -f "$cid" >/dev/null 2>&1 || true; fi
  rm -rf -- "$runtime"
}
trap cleanup EXIT
# Copy only the executable from an unstarted, network-none local container.
cid="$(docker create --pull never --network none --entrypoint /bin/false "$node_image")"
docker cp "$cid:/usr/local/bin/node" "$runtime/node"
docker rm "$cid" >/dev/null
cid=''
chmod 0755 "$runtime" "$runtime/node"
# Fixture code and node binary only; no repo, credentials, Docker socket,
# user-home, host ports or writable host data are mounted into the test.
docker run --rm --pull never --network none --user postgres \
  --cap-drop ALL --security-opt no-new-privileges \
  --mount "type=bind,src=$root,dst=/kit,readonly" \
  --mount "type=bind,src=$runtime/node,dst=/local-node,readonly" \
  --entrypoint /bin/bash "$pg_image" /kit/inside.sh
