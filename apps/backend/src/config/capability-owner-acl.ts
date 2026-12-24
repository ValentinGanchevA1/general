type Operation = 'SELECT' | 'INSERT' | 'UPDATE' | 'DELETE';
type Entry = readonly [relation: string, column: string, operation: Operation];
type OwnerKind = 'deletion' | 'cleanup';

function columns(relation: string, operation: Operation, names: readonly string[]): Entry[] {
  return names.map(name => [relation, name, operation] as const);
}

// Source-derived proposed contracts; disposable database acceptance is required.
const contracts: Record<OwnerKind, readonly Entry[]> = {
  deletion: [
    ...columns('users', 'SELECT', ['id', 'password_hash', 'auth_version', 'deleted_at']),
    ['users', 'updated_at', 'UPDATE'], ['users', '', 'DELETE'],
    ...columns('conversations', 'SELECT', ['id', 'participant_ids', 'kind']),
    ['conversations', 'last_message_at', 'UPDATE'], ['conversations', '', 'DELETE'],
    ['waves', 'conversation_id', 'SELECT'], ['waves', 'conversation_id', 'UPDATE'],
    ['user_id_verifications', 'reviewed_by', 'SELECT'], ['user_id_verifications', 'reviewed_by', 'UPDATE'],
    ...columns('analytics_external_deletion_requests', 'INSERT', ['provider', 'kind', 'subject_hash']),
    ...columns('conversation_members', 'SELECT', ['conversation_id', 'user_id', 'role', 'joined_at', 'left_at']),
    ['conversation_members', 'role', 'UPDATE'], ['account_cleanup_outbox', 'user_id', 'INSERT'],
  ],
  cleanup: [
    ['users', 'id', 'SELECT'],
    ...columns('account_cleanup_outbox', 'SELECT', ['user_id', 'status', 'attempts', 'next_attempt_at', 'lease_token', 'lease_until']),
    ...columns('account_cleanup_outbox', 'UPDATE', ['status', 'attempts', 'next_attempt_at', 'lease_token', 'lease_until', 'completed_at']),
  ],
};

/**
 * SQL predicate correlated with pg_roles alias o. Fixed source constants only.
 * Exact effective public relation/column privilege set, including grant options.
 * Schema, routine, database and non-public ACLs require separate checks.
 */
export function capabilityOwnerRelationAclSql(kind: OwnerKind): string {
  return relationAclSql(contracts[kind]);
}

/** INF direct transaction: deletion login has the exact deletion relation ACL.
 * Cleanup login must have no direct public relation privileges (routines only).
 * The separate capability-owner predicates above remain unchanged in meaning.
 */
export function workerDirectRelationAclSql(kind: OwnerKind): string {
  return relationAclSql(kind === 'deletion' ? contracts.deletion : []);
}

/** Capability login must have no direct public relation or sequence rights. */
export function workerCapabilityRelationAclSql(): string {
  return relationAclSql([]);
}

function relationAclSql(entries: readonly Entry[]): string {
  const values = entries.map(entry => '(' + entry.map(value => "'" + value + "'").join(',') + ')').join(',');
  const expected = values ? 'VALUES ' + values : 'SELECT NULL::text, NULL::text, NULL::text WHERE false';
  return `AND NOT EXISTS (
    WITH expected(rel, col, op) AS (${expected}),
    relations AS (
      SELECT c.oid, c.relname::text AS rel FROM pg_catalog.pg_class c
      JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='public' AND c.relkind IN ('r','p','v','m','f')
    ), actual AS (
      SELECT r.rel, ''::text AS col, p.op FROM relations r
      CROSS JOIN (VALUES ('SELECT'),('INSERT'),('UPDATE'),('DELETE'),('TRUNCATE'),('REFERENCES'),('TRIGGER'),('MAINTAIN')) p(op)
      WHERE pg_catalog.has_table_privilege(o.oid,r.oid,p.op)
      UNION ALL
      SELECT r.rel,a.attname::text,p.op FROM relations r
      JOIN pg_catalog.pg_attribute a ON a.attrelid=r.oid AND a.attnum>0 AND NOT a.attisdropped
      CROSS JOIN (VALUES ('SELECT'),('INSERT'),('UPDATE'),('REFERENCES')) p(op)
      WHERE pg_catalog.has_column_privilege(o.oid,r.oid,a.attnum,p.op)
    )
    (SELECT * FROM expected EXCEPT SELECT * FROM actual)
    UNION ALL
    (SELECT * FROM actual EXCEPT SELECT * FROM expected)
  )
  AND NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_class c
    JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='public' AND (
      c.relowner=o.oid OR
      CASE WHEN c.relkind='S' THEN pg_catalog.has_sequence_privilege(o.oid,c.oid,'USAGE,SELECT,UPDATE')
      WHEN c.relkind IN ('r','p','v','m','f') THEN
        pg_catalog.has_table_privilege(o.oid,c.oid,'SELECT WITH GRANT OPTION,INSERT WITH GRANT OPTION,UPDATE WITH GRANT OPTION,DELETE WITH GRANT OPTION,TRUNCATE WITH GRANT OPTION,REFERENCES WITH GRANT OPTION,TRIGGER WITH GRANT OPTION,MAINTAIN WITH GRANT OPTION')
        OR pg_catalog.has_any_column_privilege(o.oid,c.oid,'SELECT WITH GRANT OPTION,INSERT WITH GRANT OPTION,UPDATE WITH GRANT OPTION,REFERENCES WITH GRANT OPTION')
      ELSE false END
    )
  )`;
}
