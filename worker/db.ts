import { Client } from 'pg';
import { isUuid } from '../src/domain/links';

export interface HyperdriveBinding {
  readonly connectionString: string;
}

export interface QueryableClient {
  query<R extends Record<string, unknown> = Record<string, unknown>>(
    sql: string,
    params?: readonly unknown[],
  ): Promise<{ rows: R[]; rowCount?: number | null }>;
}

export interface DbEnv {
  readonly HYPERDRIVE?: HyperdriveBinding;
}

export function hasDatabase(env: DbEnv): boolean {
  return Boolean(env.HYPERDRIVE?.connectionString);
}

export async function withUserTransaction<T>(
  env: DbEnv,
  userId: string,
  fn: (client: QueryableClient) => Promise<T>,
): Promise<T> {
  if (!isUuid(userId)) {
    throw new Error('invalid_user_id');
  }
  const connectionString = env.HYPERDRIVE?.connectionString;
  if (!connectionString) {
    throw new Error('db_not_configured');
  }
  const client = new Client({ connectionString });
  await client.connect();
  try {
    await client.query('BEGIN');
    await client.query('SET LOCAL ROLE likify_app');
    await client.query(`SELECT set_config('app.current_user_id', $1, true)`, [userId]);
    const result = await fn(client as unknown as QueryableClient);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    await client.end().catch(() => {});
  }
}

export async function withResolverTransaction<T>(
  env: DbEnv,
  fn: (client: QueryableClient) => Promise<T>,
): Promise<T> {
  const connectionString = env.HYPERDRIVE?.connectionString;
  if (!connectionString) {
    throw new Error('db_not_configured');
  }
  const client = new Client({ connectionString });
  await client.connect();
  try {
    await client.query('BEGIN');
    await client.query('SET LOCAL ROLE likify_resolver');
    const result = await fn(client as unknown as QueryableClient);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    await client.end().catch(() => {});
  }
}

export async function checkDbHealth(env: DbEnv): Promise<{
  readonly db: 'connected' | 'unconfigured' | 'error';
  readonly likifyAppRole: boolean;
}> {
  if (!hasDatabase(env)) {
    return { db: 'unconfigured', likifyAppRole: false };
  }
  try {
    const client = new Client({ connectionString: env.HYPERDRIVE?.connectionString });
    await client.connect();
    try {
      await client.query('BEGIN');
      await client.query('SET LOCAL ROLE likify_app');
      const res = await client.query<{ ok: number; role_name: string }>(
        'SELECT 1 AS ok, current_user::text AS role_name',
      );
      await client.query('COMMIT');
      const row = res.rows[0];
      return {
        db: row?.ok === 1 ? 'connected' : 'error',
        likifyAppRole: row?.role_name === 'likify_app',
      };
    } finally {
      await client.end().catch(() => {});
    }
  } catch {
    return { db: 'error', likifyAppRole: false };
  }
}
