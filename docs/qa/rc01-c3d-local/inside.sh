#!/usr/bin/env bash
set -euo pipefail
umask 077
# The container is network-none; never use inherited provider credentials.
unset PGHOST PGHOSTADDR PGPORT PGUSER PGDATABASE PGPASSWORD PGPASSFILE PGSSLMODE PGSSLROOTCERT PGSERVICE PGOPTIONS DATABASE_URL REDIS_URL
[[ "$(id -un)" == postgres ]]
[[ "$(ls /sys/class/net | sort | tr '\n' ' ')" == 'lo ' ]] || { echo 'Non-loopback interface detected' >&2; exit 2; }
bindir="$(pg_config --bindir)"
for cmd in initdb pg_ctl psql pg_dump pg_restore; do [[ -x "$bindir/$cmd" ]]; done
command -v openssl >/dev/null
/local-node --version
version="$("$bindir/pg_dump" --version)"
[[ "$version" =~ PostgreSQL\)\ 17\.([0-9]+) ]] && (( BASH_REMATCH[1] >= 12 )) || { echo 'PG17.12+ required' >&2; exit 2; }
echo "$version"
root="$(mktemp -d)"
export NEXUS_LOCAL_ROOT="$root" NEXUS_LOCAL_BIN="$bindir"
cleanup() {
  "$bindir/pg_ctl" -D "$root/data" -m fast -w stop >/dev/null 2>&1 || true
  rm -rf -- "$root"
}
trap cleanup EXIT
mkdir "$root/socket" "$root/out"
"$bindir/initdb" -D "$root/data" --auth-local=trust --auth-host=scram-sha-256 --no-locale >/dev/null
openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj '/CN=NEXUS synthetic local CA' \
  -keyout "$root/ca.key" -out "$root/ca.pem" >/dev/null 2>&1
openssl req -new -newkey rsa:2048 -nodes -subj '/CN=127.0.0.1' \
  -keyout "$root/server.key" -out "$root/server.csr" >/dev/null 2>&1
printf 'subjectAltName=IP:127.0.0.1\nextendedKeyUsage=serverAuth\n' > "$root/san.conf"
openssl x509 -req -in "$root/server.csr" -CA "$root/ca.pem" -CAkey "$root/ca.key" -CAcreateserial \
  -days 1 -extfile "$root/san.conf" -out "$root/server.pem" >/dev/null 2>&1
chmod 0600 "$root/server.key"
printf "listen_addresses='127.0.0.1'\nport=55432\nunix_socket_directories='%s/socket'\nssl=on\nssl_cert_file='%s/server.pem'\nssl_key_file='%s/server.key'\n" "$root" "$root" "$root" >> "$root/data/postgresql.conf"
cat > "$root/data/pg_hba.conf" <<'HBA'
local all postgres trust
hostssl postgres nexus_staging_migrator 127.0.0.1/32 scram-sha-256
host all all 0.0.0.0/0 reject
host all all ::0/0 reject
HBA
"$bindir/pg_ctl" -D "$root/data" -l "$root/server.log" -w start >/dev/null
/local-node /kit/integration.cjs
