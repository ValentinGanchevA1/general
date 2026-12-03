-- Read-only attestation for the proposed NEXUS application ACL. A passing result
-- is zero rows. Run on PostgreSQL 17 with the approved disposable fixture or
-- under separately authorized catalog access to the intended staging target.
WITH api_roles AS (
  SELECT oid, rolname
  FROM pg_catalog.pg_roles
  WHERE rolname IN ('anon', 'authenticated', 'service_role')
), principals AS (
  SELECT api.rolname AS api_role, candidate.oid, candidate.rolname AS principal
  FROM api_roles AS api
  CROSS JOIN pg_catalog.pg_roles AS candidate
  WHERE candidate.oid = api.oid OR pg_catalog.pg_has_role(api.oid, candidate.oid, 'SET')
), application_schemas AS (
  SELECT oid, nspname
  FROM pg_catalog.pg_namespace
  WHERE nspname IN ('public', 'account_cleanup')
), relations AS (
  SELECT c.oid, c.relkind, format('%I.%I', s.nspname, c.relname) AS object
  FROM pg_catalog.pg_class AS c
  JOIN application_schemas AS s ON s.oid = c.relnamespace
  WHERE c.relkind IN ('r', 'p', 'v', 'm', 'f', 'S')
    AND NOT EXISTS (
      SELECT 1 FROM pg_catalog.pg_depend AS d
      WHERE d.classid = 'pg_catalog.pg_class'::regclass
        AND d.objid = c.oid AND d.deptype = 'e'
    )
), routines AS (
  SELECT p.oid, format('%I.%I(%s)', s.nspname, p.proname,
    pg_catalog.pg_get_function_identity_arguments(p.oid)) AS object
  FROM pg_catalog.pg_proc AS p
  JOIN application_schemas AS s ON s.oid = p.pronamespace
  WHERE NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_depend AS d
    WHERE d.classid = 'pg_catalog.pg_proc'::regclass
      AND d.objid = p.oid AND d.deptype = 'e'
  )
), findings AS (
  SELECT expected.name::name AS api_role, expected.name::name AS principal,
    'missing_role' AS surface, expected.name AS object
  FROM (VALUES ('anon'), ('authenticated'), ('service_role')) AS expected(name)
  WHERE NOT EXISTS (SELECT 1 FROM api_roles WHERE rolname = expected.name)

  UNION ALL
  SELECT p.api_role, p.principal, 'schema', s.nspname::text
  FROM principals AS p CROSS JOIN application_schemas AS s
  WHERE pg_catalog.has_schema_privilege(p.oid, s.oid, 'CREATE')
    OR (s.nspname = 'account_cleanup' AND pg_catalog.has_schema_privilege(p.oid, s.oid, 'USAGE'))

  UNION ALL
  SELECT p.api_role, p.principal, 'relation', r.object
  FROM principals AS p CROSS JOIN relations AS r
  WHERE CASE WHEN r.relkind <> 'S' THEN
    pg_catalog.has_table_privilege(p.oid, r.oid,
      'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN')
    OR pg_catalog.has_any_column_privilege(p.oid, r.oid, 'SELECT,INSERT,UPDATE,REFERENCES')
    ELSE false END

  UNION ALL
  SELECT p.api_role, p.principal, 'sequence', r.object
  FROM principals AS p CROSS JOIN relations AS r
  WHERE CASE WHEN r.relkind = 'S' THEN
    pg_catalog.has_sequence_privilege(p.oid, r.oid, 'USAGE,SELECT,UPDATE')
    ELSE false END

  UNION ALL
  SELECT p.api_role, p.principal, 'routine', r.object
  FROM principals AS p CROSS JOIN routines AS r
  WHERE pg_catalog.has_function_privilege(p.oid, r.oid, 'EXECUTE')

  UNION ALL
  SELECT p.api_role, p.principal, 'default_acl', format('%I:%s:%s', creator.rolname,
    COALESCE(s.nspname::text, 'database-wide'), d.defaclobjtype)
  FROM pg_catalog.pg_default_acl AS d
  JOIN pg_catalog.pg_roles AS creator ON creator.oid = d.defaclrole
  LEFT JOIN application_schemas AS s ON s.oid = d.defaclnamespace
  CROSS JOIN LATERAL pg_catalog.aclexplode(d.defaclacl) AS grant_entry
  CROSS JOIN principals AS p
  WHERE creator.rolname = 'nexus_staging_migrator'
    AND (d.defaclnamespace = 0 OR s.oid IS NOT NULL)
    AND d.defaclobjtype IN ('r', 'S', 'f')
    AND CASE WHEN grant_entry.grantee = 0 THEN true
      ELSE pg_catalog.pg_has_role(p.oid, grant_entry.grantee, 'USAGE')
    END
)
SELECT DISTINCT api_role, principal, surface, object
FROM findings
ORDER BY api_role, principal, surface, object;
