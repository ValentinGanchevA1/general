#!/usr/bin/env bash
# Disposable TLS fixture; no staging/production configuration is consumed.
set -euo pipefail
if [[ "${GITHUB_ACTIONS:-}" != true || "${NEXUS_DISPOSABLE_TLS_REHEARSAL:-}" != 1 ]]; then
  echo 'Refusing non-disposable TLS rehearsal' >&2
  exit 2
fi
docker() { command docker --host unix:///var/run/docker.sock "$@"; }
root="$(mktemp -d)"
pg="nexus-tls-pg-${root##*/}"
redis="nexus-tls-redis-${root##*/}"
cleanup() {
  docker rm -f "$pg" "$redis" >/dev/null 2>&1 || true
  rm -rf -- "$root"
}
trap cleanup EXIT
chmod 700 "$root"
mkdir "$root/certs"
chmod 755 "$root/certs"
certs="$root/certs"
openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj '/CN=Nexus ephemeral QA CA' \
  -keyout "$root/ca.key" -out "$certs/ca.crt" >/dev/null 2>&1
openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj '/CN=Nexus unrelated QA CA' \
  -keyout "$root/other.key" -out "$certs/other.crt" >/dev/null 2>&1

make_leaf() {
  local name="$1"
  openssl req -new -newkey rsa:2048 -nodes -subj "/CN=$name" \
    -keyout "$certs/server.key" -out "$root/server.csr" >/dev/null 2>&1
  printf 'subjectAltName=DNS:%s\nextendedKeyUsage=serverAuth\n' "$name" > "$root/extensions"
  openssl x509 -req -in "$root/server.csr" -CA "$certs/ca.crt" -CAkey "$root/ca.key" \
    -CAcreateserial -days 1 -extfile "$root/extensions" -out "$certs/server.crt" >/dev/null 2>&1
  # Only the disposable container root needs to read the key.
  chmod 600 "$certs/server.key"
}

wait_ready() {
  local name="$1" i
  for i in $(seq 1 60); do
    if docker exec "$pg" pg_isready -q -h 127.0.0.1 -U tls_fixture_admin -d postgres &&
       docker exec "$redis" redis-cli --tls --cacert /fixture/ca.crt --sni "$name" \
         -p 6379 -a tls_fixture_redis_password ping 2>/dev/null | grep -qx PONG; then
      return 0
    fi
    sleep 1
  done
  echo 'Disposable TLS services failed readiness' >&2
  return 1
}

start_services() {
  local name="$1"
  docker run --pull=never --rm -d --name "$pg" -p 127.0.0.1::5432 \
    -e POSTGRES_USER=tls_fixture_admin -e POSTGRES_PASSWORD=tls_fixture_admin_password \
    -e POSTGRES_DB=postgres -v "$certs:/fixture:ro" --entrypoint sh \
    postgis/postgis:17-3.7 -ec '
      install -d -m 700 -o postgres -g postgres /tmp/nexus-tls
      install -m 600 -o postgres -g postgres /fixture/server.key /tmp/nexus-tls/server.key
      install -m 644 -o postgres -g postgres /fixture/server.crt /tmp/nexus-tls/server.crt
      exec docker-entrypoint.sh postgres -c ssl=on -c ssl_cert_file=/tmp/nexus-tls/server.crt -c ssl_key_file=/tmp/nexus-tls/server.key
    ' >/dev/null
  docker run --pull=never --rm -d --name "$redis" -p 127.0.0.1::6379 \
    --user 0:0 -v "$certs:/fixture:ro" --entrypoint redis-server redis:7-alpine \
    --port 0 --tls-port 6379 --tls-cert-file /fixture/server.crt \
    --tls-key-file /fixture/server.key --tls-ca-cert-file /fixture/ca.crt \
    --tls-auth-clients no --requirepass tls_fixture_redis_password --save '' --appendonly no >/dev/null
  wait_ready "$name"
  # Use only the disposable container's Unix socket. No external SQL connection.
  docker exec -i "$pg" psql -X -v ON_ERROR_STOP=1 -U tls_fixture_admin -d postgres >/dev/null <<'SQL'
CREATE ROLE nexus_staging_runtime NOLOGIN;
CREATE ROLE nexus_staging_migrator NOLOGIN;
CREATE ROLE nexus_staging_api_login LOGIN INHERIT PASSWORD 'tls_fixture_db_password';
GRANT nexus_staging_runtime TO nexus_staging_api_login;
CREATE TABLE public.schema_migrations (filename text PRIMARY KEY);
ALTER TABLE public.schema_migrations OWNER TO nexus_staging_migrator;
REVOKE ALL ON public.schema_migrations FROM PUBLIC;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
SQL
}

port_of() {
  local addr
  addr="$(docker port "$1" "$2")"
  [[ "$addr" =~ ^127\.0\.0\.1:[0-9]+$ ]]
  printf '%s' "${addr##*:}"
}

run_tests() {
  local mode="$1" ca="$2"
  # Clean environment: no provider URL, credential, NODE_OPTIONS or DEBUG.
  env -i PATH="$PATH" HOME="$HOME" GITHUB_ACTIONS=true NEXUS_DISPOSABLE_TLS_REHEARSAL=1 \
    NODE_EXTRA_CA_CERTS="$ca" NEXUS_TLS_TEST_CA="$ca" NEXUS_TLS_TEST_MODE="$mode" \
    NEXUS_TLS_PG_PORT="$(port_of "$pg" 5432/tcp)" NEXUS_TLS_REDIS_PORT="$(port_of "$redis" 6379/tcp)" \
    node --dns-result-order=ipv4first --experimental-strip-types --test --test-timeout=20000 \
      apps/backend/scripts/staging-runtime-attestation-tls.test.cjs
}

make_leaf localhost
openssl verify -CAfile "$certs/ca.crt" -verify_hostname localhost "$certs/server.crt" >/dev/null
if openssl verify -CAfile "$certs/other.crt" "$certs/server.crt" >/dev/null 2>&1; then
  echo "Unexpected trust of unrelated CA" >&2; exit 1
fi
start_services localhost
run_tests trusted "$certs/ca.crt"
run_tests untrusted "$certs/other.crt"
docker rm -f "$pg" "$redis" >/dev/null
make_leaf wrong.invalid
openssl verify -CAfile "$certs/ca.crt" -verify_hostname wrong.invalid "$certs/server.crt" >/dev/null
if openssl verify -CAfile "$certs/ca.crt" -verify_hostname localhost "$certs/server.crt" >/dev/null 2>&1; then
  echo "Unexpected matching fixture hostname" >&2; exit 1
fi
start_services wrong.invalid
run_tests mismatch "$certs/ca.crt"
