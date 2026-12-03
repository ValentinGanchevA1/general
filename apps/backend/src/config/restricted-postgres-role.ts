import type { DataSource } from 'typeorm';

export async function assertRestrictedRole(db: DataSource, role: string): Promise<void> {
  const [identity] = await db.query<Array<{ login: string; effective: string; restricted: boolean }>>(
    `SELECT session_user::text AS login, current_user::text AS effective,
       NOT (rolsuper OR rolcreaterole OR rolcreatedb OR rolbypassrls OR rolreplication OR rolinherit)
       AND NOT EXISTS (SELECT 1 FROM pg_auth_members WHERE member = pg_roles.oid) AS restricted
     FROM pg_roles WHERE rolname = current_user`,
  );
  if (identity?.login !== role || identity.effective !== role || !identity.restricted) {
    throw new Error('Restricted database identity verification failed');
  }
}
