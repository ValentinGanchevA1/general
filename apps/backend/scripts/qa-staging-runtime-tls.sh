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
-- Synthetic worker fixture only: no real account deletion routines or application rows.
CREATE ROLE nexus_staging_deletion_worker LOGIN PASSWORD 'tls_fixture_deletion_password';
CREATE ROLE nexus_staging_cleanup_worker LOGIN PASSWORD 'tls_fixture_cleanup_password';
CREATE ROLE nexus_account_deletion_owner NOLOGIN;
CREATE ROLE tls_fixture_membership NOLOGIN;
CREATE TABLE public.worker_probe_fixture (marker text);
INSERT INTO public.worker_probe_fixture VALUES ('nexus-disposable-worker-probe-v1');
CREATE SEQUENCE public.worker_probe_sequence;
CREATE FUNCTION public.delete_account_atomic(uuid,text,integer) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,extensions,pg_temp AS $fixture$
BEGIN RAISE EXCEPTION 'Fixture routine must not execute'; END; $fixture$;
CREATE FUNCTION public.claim_account_cleanup() RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $fixture$
BEGIN RAISE EXCEPTION 'Fixture routine must not execute'; END; $fixture$;
CREATE FUNCTION public.finish_account_cleanup(uuid,uuid,boolean) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $fixture$
BEGIN RAISE EXCEPTION 'Fixture routine must not execute'; END; $fixture$;
CREATE FUNCTION public.reap_account_cleanup() RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $fixture$
BEGIN RAISE EXCEPTION 'Fixture routine must not execute'; END; $fixture$;
CREATE FUNCTION public.worker_probe_unrelated() RETURNS boolean LANGUAGE sql AS 'SELECT false';
ALTER FUNCTION public.delete_account_atomic(uuid,text,integer) OWNER TO nexus_account_deletion_owner;
-- PostGIS may have PUBLIC grants in public. The positive fixture models a
-- restricted catalog, not the actual provider grants or migration DDL.
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM PUBLIC;
REVOKE EXECUTE ON ALL ROUTINES IN SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO nexus_staging_deletion_worker,nexus_staging_cleanup_worker;
GRANT EXECUTE ON FUNCTION public.delete_account_atomic(uuid,text,integer) TO nexus_staging_deletion_worker;
GRANT EXECUTE ON FUNCTION public.claim_account_cleanup(),public.finish_account_cleanup(uuid,uuid,boolean),public.reap_account_cleanup() TO nexus_staging_cleanup_worker;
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

run_worker_pool_tests() {
  # Only in the already-created loopback container, after the read-only probe
  # fixtures. Replace the deliberately non-executable stubs with harmless
  # audit-only routines. No account data or provider calls are involved.
  docker exec -i "$pg" psql -X -v ON_ERROR_STOP=1 -U tls_fixture_admin -d postgres >/dev/null <<'SQL'
DROP FUNCTION public.delete_account_atomic(uuid,text,integer);
DROP FUNCTION public.claim_account_cleanup();
DROP FUNCTION public.finish_account_cleanup(uuid,uuid,boolean);
DROP FUNCTION public.reap_account_cleanup();
CREATE TABLE public.worker_pool_audit (ordinal bigint GENERATED ALWAYS AS IDENTITY, operation text NOT NULL, pid integer NOT NULL);
GRANT INSERT ON public.worker_pool_audit TO nexus_account_deletion_owner;
GRANT USAGE ON SEQUENCE public.worker_pool_audit_ordinal_seq TO nexus_account_deletion_owner;
CREATE FUNCTION public.delete_account_atomic(uuid,text,integer) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,extensions,pg_temp AS $pool$
BEGIN
  PERFORM pg_sleep(0.15);
  INSERT INTO public.worker_pool_audit(operation,pid) VALUES ('delete',pg_backend_pid());
  RETURN 'deleted';
END; $pool$;
CREATE FUNCTION public.claim_account_cleanup() RETURNS TABLE(user_id uuid,lease_token uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $pool$
BEGIN
  INSERT INTO public.worker_pool_audit(operation,pid) VALUES ('claim',pg_backend_pid());
  RETURN QUERY SELECT '00000000-0000-4000-8000-000000000001'::uuid,'00000000-0000-4000-8000-000000000002'::uuid;
END; $pool$;
CREATE FUNCTION public.finish_account_cleanup(uuid,uuid,boolean) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $pool$
BEGIN
  INSERT INTO public.worker_pool_audit(operation,pid) VALUES ('finish',pg_backend_pid());
  RETURN true;
END; $pool$;
CREATE FUNCTION public.reap_account_cleanup() RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $pool$
BEGIN
  INSERT INTO public.worker_pool_audit(operation,pid) VALUES ('reap',pg_backend_pid());
  RETURN 0;
END; $pool$;
ALTER FUNCTION public.delete_account_atomic(uuid,text,integer) OWNER TO nexus_account_deletion_owner;
REVOKE EXECUTE ON FUNCTION public.delete_account_atomic(uuid,text,integer),public.claim_account_cleanup(),public.finish_account_cleanup(uuid,uuid,boolean),public.reap_account_cleanup() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.delete_account_atomic(uuid,text,integer) TO nexus_staging_deletion_worker;
GRANT EXECUTE ON FUNCTION public.claim_account_cleanup(),public.finish_account_cleanup(uuid,uuid,boolean),public.reap_account_cleanup() TO nexus_staging_cleanup_worker;
SQL
  env -i PATH="$PATH" HOME="$HOME" GITHUB_ACTIONS=true NEXUS_DISPOSABLE_WORKER_POOL_REHEARSAL=1 \
    NEXUS_TLS_TEST_CA="$certs/ca.crt" NEXUS_TLS_PG_PORT="$(port_of "$pg" 5432/tcp)" \
    NODE_OPTIONS=--dns-result-order=ipv4first \
    pnpm --filter @g88/backend exec jest --ci --verbose --runInBand --runTestsByPath src/modules/users/worker-runtime-pool.integration.spec.ts
}

make_leaf localhost
openssl verify -CAfile "$certs/ca.crt" -verify_hostname localhost "$certs/server.crt" >/dev/null
if openssl verify -CAfile "$certs/other.crt" "$certs/server.crt" >/dev/null 2>&1; then
  echo "Unexpected trust of unrelated CA" >&2; exit 1
fi
start_services localhost
run_tests trusted "$certs/ca.crt"
run_tests untrusted "$certs/other.crt"
run_worker_pool_tests
docker rm -f "$pg" "$redis" >/dev/null
make_leaf wrong.invalid
openssl verify -CAfile "$certs/ca.crt" -verify_hostname wrong.invalid "$certs/server.crt" >/dev/null
if openssl verify -CAfile "$certs/ca.crt" -verify_hostname localhost "$certs/server.crt" >/dev/null 2>&1; then
  echo "Unexpected matching fixture hostname" >&2; exit 1
fi
start_services wrong.invalid
run_tests mismatch "$certs/ca.crt"
