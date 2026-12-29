// Fixed catalog predicates for the INF metadata review only.
// System catalogs and the known disposable extension dependencies are not
// app-owned objects. Their exact privileges still require a separate review.
// Never infer that an arbitrary object is trusted from its schema name alone.
function applicationNamespaceSql(): string {
  return `n.nspname NOT IN ('public','pg_catalog','information_schema','pg_toast')
      AND n.nspname !~ '^pg_(toast_)?temp_[0-9]+$'`;
}

function approvedExtensionMemberSql(catalog: 'pg_class' | 'pg_proc', object: 'c' | 'p'): string {
  return `EXISTS (
        SELECT 1 FROM pg_catalog.pg_depend d JOIN pg_catalog.pg_extension e ON e.oid=d.refobjid
        WHERE d.classid='pg_catalog.${catalog}'::pg_catalog.regclass
          AND d.objid=${object}.oid AND d.objsubid=0
          AND d.refclassid='pg_catalog.pg_extension'::pg_catalog.regclass
          AND d.refobjsubid=0 AND d.deptype='e'
          AND n.nspname='extensions' AND e.extnamespace=n.oid
          AND e.extname IN ('postgis','pgcrypto','citext')
      )`;
}

/** Scoped non-public ACL predicate correlated with pg_roles alias o.
 * Deny ownership, schema CREATE, and effective privileges on non-extension
 * application relations/routines. Do not waive ownership or CREATE checks for
 * extensions. Schema USAGE, database privileges, system catalog privileges
 * and exact extension-member ACLs are separate managed review gates.
 */
export function nonPublicWorkerAclSql(): string {
  const namespace = applicationNamespaceSql();
  return `AND NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_namespace n
    WHERE ${namespace}
      AND (n.nspowner=o.oid OR pg_catalog.has_schema_privilege(o.oid,n.oid,'CREATE'))
  )
  AND NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_class c
    JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
    WHERE ${namespace}
      AND c.relkind IN ('r','p','v','m','f','S')
      AND (c.relowner=o.oid OR (
        NOT ${approvedExtensionMemberSql('pg_class', 'c')}
        AND CASE WHEN c.relkind='S' THEN
          pg_catalog.has_sequence_privilege(o.oid,c.oid,'USAGE,SELECT,UPDATE')
        ELSE pg_catalog.has_table_privilege(o.oid,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN')
          OR pg_catalog.has_any_column_privilege(o.oid,c.oid,'SELECT,INSERT,UPDATE,REFERENCES')
        END
      ))
  )
  AND NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_proc p
    JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
    WHERE ${namespace}
      AND (p.proowner=o.oid OR (
        NOT ${approvedExtensionMemberSql('pg_proc', 'p')}
        AND pg_catalog.has_function_privilege(o.oid,p.oid,'EXECUTE')
      ))
  )`;
}
