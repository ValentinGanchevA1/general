#!/usr/bin/env bash
# RC14-P1.3 replay only; historical P1.2 source and runner pins remain immutable.
set -euo pipefail
umask 077
source_commit=5d3f30c5a47e4936e7478c9b9996cac48058a4e4
pg_image=sha256:6a01569e512c9a8650b51b60f167fbccc05f3604078f646b26162bddb77bcdc8
node_image=sha256:9a2ed90cd91b1f3412affe080b62e69b057ba8661d9844e143a6bbd76a23260f
if [[ $# != 2 || ( "$1" != --verify-only && "$1" != --run ) ]]; then
  echo 'Usage: bash replay.sh --verify-only|--run <local-git-checkout>' >&2
  exit 2
fi
mode="$1"
repo="$(cd -- "$2" && pwd -P)"
if [[ -n "${DOCKER_HOST:-}" || -n "${DOCKER_CONTEXT:-}" ]]; then
  echo 'Docker environment override rejected' >&2
  exit 2
fi
# Do not honor inherited Git directory/object overrides or replace refs.
git_clean() {
  env -i PATH="$PATH" HOME="$HOME" GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null \
    git --no-replace-objects -C "$repo" "$@"
}
[[ "$(git_clean rev-parse --verify "$source_commit^{commit}")" == "$source_commit" ]] || {
  echo 'Pinned source commit missing or unresolved; no automatic fetch' >&2
  exit 2
}
kit="$(mktemp -d /tmp/nexus-rc14-p13.XXXXXXXX)"
trap 'rm -rf -- "$kit"' EXIT
count=0
while read -r blob digest path; do
  filename="${path##*/}"
  [[ "$(git_clean rev-parse "$source_commit:$path")" == "$blob" ]]
  git_clean cat-file blob "$source_commit:$path" > "$kit/$filename"
  [[ "$(git_clean hash-object --no-filters "$kit/$filename")" == "$blob" ]]
  (cd "$kit" && printf '%s  %s\n' "$digest" "$filename" | sha256sum --check --status)
  printf 'VERIFIED %s %s\n' "$filename" "$blob"
  count=$((count+1))
done <<'PINNED'
225496a43ec32c97622a5f7542f0a910319a2ab3 f3e5053e01a98c94182fa6228be1903cdd902ad65b27e79353028ea6a9006b6b docs/qa/rc01-c3d-local/inside.sh
e38f24462fef5c9255b05e2f5907a7d97f8ef795 cfb285582b2adb36c955ad849850d30932d6c736a4bb32597478638b90e4455e docs/qa/rc01-c3d-local/integration.cjs
b73f42079bbb2253cd80266edd8b704fd55de526 2a7182cf40f87e8fc4b547c5644fc3b9ebc8f2ae8ef19965cd001a1384fc4327 docs/qa/rc14-p1.3-local/probes.cjs
888aa1e59453fe257d37340ea5ba5fe9ec521108 74c3e1e796b834cda87691894df32efbf830e9662bf6ea441eacaea8455a95a8 docs/qa/rc01-c3d-local/run-local.sh
9758f97cff4725b97a85d1e74d9559bf75aa4232 2d9525b92fbece8c6a95d1affd8c3cb8bfea8978a69eded307db31622fd48555 apps/backend/scripts/rc01-backup-capture-adapter.cjs
536954dec2a923f63274959834894fa6f44866b6 cfd9067146294a9b77e8a43b2de9507de0f416fbc72bdf3b26157a597b92eb0b apps/backend/scripts/rc01-backup-harness.cjs
25570791246ee1ae53985416c71dd3389370b0ba 99cf91cb9b3178a1628ad042ba7a10147c4bb9b8ca2e071d840561fde0d58dcf apps/backend/scripts/rc01-backup-source-manifest.json
86629224b75b288fa4d810392837e8946806b921 98a3a8fbe80c94dda53e1a64d4be28ee8fae848a1e4a6490fae8b419bb4e9c07 apps/backend/scripts/inf-09b-managed-baseline.json
PINNED
[[ "$count" == 8 ]]
[[ "$(find "$kit" -mindepth 1 -maxdepth 1 -type f | wc -l)" == 8 ]]
bash -n "$kit/inside.sh"
bash -n "$kit/run-local.sh"
echo "RC14_P13_SOURCE_COMMIT=$source_commit"
echo 'RC14_P13_KIT_BLOBS_8_OF_8_PASS'
if [[ "$mode" == --verify-only ]]; then
  echo 'RC14_P13_VERIFY_ONLY; PostgreSQL execution not performed'
  exit 0
fi
if [[ "$(uname -s)" != Linux ]]; then
  echo 'Linux/WSL and local Docker Engine required' >&2
  exit 2
fi
command -v docker >/dev/null
docker_clean() { env -i PATH="$PATH" HOME="$HOME" docker "$@"; }
context="$(docker_clean context show)"
endpoint="$(docker_clean context inspect "$context" --format '{{.Endpoints.docker.Host}}')"
case "$endpoint" in
  unix://*|npipe://*) ;;
  *) echo 'Remote Docker context rejected' >&2; exit 2 ;;
esac
# Exact historical image IDs must already exist. Never pull or substitute.
[[ "$(docker_clean image inspect "$pg_image" --format '{{.Id}}')" == "$pg_image" ]]
[[ "$(docker_clean image inspect "$node_image" --format '{{.Id}}')" == "$node_image" ]]
# The kit contains only the eight verified synthetic source files.
chmod 0755 "$kit"
chmod 0644 "$kit"/*
# Preserve local Docker context but do not inherit provider credential variables.
env -i PATH="$PATH" HOME="$HOME" bash "$kit/run-local.sh" "$pg_image" "$node_image"
echo "RC14_P13_REPLAY_COMPLETED source=$source_commit"
