# RC01.05-C.3-D R2 — synthetic local fixture only

See [evidence and limitations](../NEXUS_RC01_05_C3E_MANAGED_BACKUP_READINESS.md). These are the exact delivered R2 runner files. The managed target marker inside the JavaScript is never used for network access; the injected local dependencies use 127.0.0.1 in a network-none Docker container. Never instantiate the managed dependency factory for this fixture.

## Reproduce the local runner (only under authorized disposable synthetic testing)

Use WSL/bash with local Docker Desktop Linux, existing images and no environment override. From a Git checkout containing these evidence files, stage exactly seven files into a new temporary directory outside the repository. Do not run run-local.sh directly from the repository or a directory containing other files. The runner mounts its directory read-only into a container. No credentials, real data, real dumps, repository or home directory may enter the kit.

```bash
set -euo pipefail
umask 077
source_commit=b04c8f3bf69e45d383406c75845506e3ac199c9a
kit=$(mktemp -d)
trap 'rm -rf -- "$kit"' EXIT

for file in integration.cjs run-local.sh inside.sh; do
  cp "docs/qa/rc01-c3d-local/$file" "$kit/$file"
done
for file in rc01-backup-capture-adapter.cjs rc01-backup-harness.cjs \
  rc01-backup-source-manifest.json inf-09b-managed-baseline.json; do
  git show "$source_commit:apps/backend/scripts/$file" > "$kit/$file"
done
cd "$kit"
sha256sum -c <<'HASHES'
13c9c4aa701afecd3d51d21a5c9dd21a930a4f7544422a3d2ffc33106e45c7e6  integration.cjs
74c3e1e796b834cda87691894df32efbf830e9662bf6ea441eacaea8455a95a8  run-local.sh
f3e5053e01a98c94182fa6228be1903cdd902ad65b27e79353028ea6a9006b6b  inside.sh
HASHES
test "$(git hash-object rc01-backup-capture-adapter.cjs)" = 55818d82e546bf4102d9786eca3fb1c58650df5d
test "$(git hash-object rc01-backup-harness.cjs)" = cb174cffb5e0f0f38d5b556200905097cd753080
test "$(git hash-object rc01-backup-source-manifest.json)" = 25570791246ee1ae53985416c71dd3389370b0ba
test "$(git hash-object inf-09b-managed-baseline.json)" = 86629224b75b288fa4d810392837e8946806b921
# Synthetic code and catalog shape only; make the bind mount readable by postgres.
chmod 0755 "$kit"
chmod 0644 ./*
# Exact local image IDs reported by the operator. --pull never in the runner.
bash run-local.sh \
  sha256:6a01569e512c9a8650b51b60f167fbccc05f3604078f646b26162bddb77bcdc8 \
  sha256:9a2ed90cd91b1f3412affe080b62e69b057ba8661d9844e143a6bbd76a23260f
```

Any missing image, hash mismatch, non-local Docker context or failed stage is a stop. No pulls, managed sessions or real data. The command above reconstructs the kit from byte-pinned sources; it was not independently executed against Docker in C.3-E. Report sanitized stage results only.
