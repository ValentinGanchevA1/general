#!/bin/sh
# Runs only as the postgres OS user inside the disposable CI service.
set -eu

test "${NEXUS_DISPOSABLE_PITR:-}" = 1
test "$(id -un)" = postgres
test -n "${POSTGRES_PASSWORD:-}"
test -d "${PGDATA:?}/pg_wal"

unset PGHOSTADDR PGSERVICE PGOPTIONS
export PGHOST=127.0.0.1 PGPORT=5432 PGUSER=nexa_qa PGPASSWORD="$POSTGRES_PASSWORD"
export PGDATABASE=nexa_qa_restore
identity=$(psql -XAt -v ON_ERROR_STOP=1 -c "
  SELECT current_database(), session_user,
         current_setting('server_version_num')::integer / 10000,
         NOT pg_is_in_recovery()")
test "$identity" = 'nexa_qa_restore|nexa_qa|17|t'

work=$(mktemp -d /tmp/nexus-disposable-pitr.XXXXXX)
backup="$work/backup"
archive="$work/wal"
log="$work/recovery.log"
recovery_port=55432
mkdir "$archive"
trap 'if test -f "$backup/postmaster.pid"; then pg_ctl -D "$backup" --mode=fast --wait stop; fi' EXIT

fixture=14bce319-4905-43ad-b674-bc8bacffaa02
attempts="SELECT attempts FROM account_cleanup.jobs WHERE user_id = '$fixture'"
test "$(psql -XAt -v ON_ERROR_STOP=1 -c "$attempts")" = 0

start=$(date +%s)
pg_basebackup --pgdata="$backup" --format=plain --wal-method=stream --checkpoint=fast
pg_verifybackup "$backup"

psql -X -v ON_ERROR_STOP=1 -c   "UPDATE account_cleanup.jobs SET attempts=7 WHERE user_id='$fixture'" >/dev/null
test "$(psql -XAt -v ON_ERROR_STOP=1 -c "$attempts")" = 7
segment=$(psql -XAt -v ON_ERROR_STOP=1 -c   "SELECT pg_walfile_name(pg_create_restore_point('nexus_disposable_before_bad_write'))")
psql -X -v ON_ERROR_STOP=1 -c   "UPDATE account_cleanup.jobs SET attempts=8 WHERE user_id='$fixture'" >/dev/null
psql -X -v ON_ERROR_STOP=1 -c 'SELECT pg_switch_wal()' >/dev/null
test "$(psql -XAt -v ON_ERROR_STOP=1 -c "$attempts")" = 8

# Retain copies of completed segment files without changing the source cluster.
for file in "$PGDATA"/pg_wal/*; do
  name=${file##*/}
  if printf '%s\n' "$name" | grep -Eq '^[0-9A-F]{24}$'; then
    cp "$file" "$archive/$name"
  fi
done
test -s "$archive/$segment"

cat >>"$backup/postgresql.auto.conf" <<EOF
restore_command = 'cp $archive/%f %p'
recovery_target_name = 'nexus_disposable_before_bad_write'
recovery_target_timeline = 'current'
recovery_target_action = 'promote'
EOF
touch "$backup/recovery.signal"
if ! pg_ctl -D "$backup" -l "$log" -o "-h 127.0.0.1 -p $recovery_port -k $work" --timeout=45 --wait start; then
  tail -n 40 "$log"
  exit 1
fi

export PGPORT="$recovery_port"
ready=false
for attempt in $(seq 1 30); do
  if test "$(psql -XAt -v ON_ERROR_STOP=1 -c 'SELECT NOT pg_is_in_recovery()')" = t; then
    ready=true
    break
  fi
  sleep 1
done
if test "$ready" != true; then
  tail -n 40 "$log"
  exit 1
fi
test "$(psql -XAt -v ON_ERROR_STOP=1 -c "$attempts")" = 7
test "$(psql -XAt -v ON_ERROR_STOP=1 -c 'SELECT count(*) FROM public.schema_migrations')" = 71
findings=$(psql -XAt -v ON_ERROR_STOP=1 -f /tmp/nexus-data-api-pitr-attestation.sql)
test -z "$findings"
elapsed=$(($(date +%s) - start))
printf 'Disposable PITR reached the named WAL restore point in %s s. Pre-point queue state, 71 ledger entries and API ACL verified.\n' "$elapsed"
