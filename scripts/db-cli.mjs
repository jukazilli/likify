import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const { Client } = pg;

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const MIGRATIONS_DIR = path.join(ROOT_DIR, 'db');
const ADVISORY_LOCK_KEY = 73914021;

function resolveTargetEnv(argv) {
  let envName = 'staging';
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg.startsWith('--env=')) {
      envName = arg.slice('--env='.length).trim().toLowerCase();
    } else if (arg === '--env' && argv[i + 1]) {
      envName = String(argv[i + 1]).trim().toLowerCase();
      i += 1;
    }
  }
  if (envName === 'prod' || envName === 'production') {
    return { name: 'production', filePath: path.join(ROOT_DIR, '.env.production') };
  }
  if (envName === 'staging' || envName === 'stage') {
    return { name: 'staging', filePath: path.join(ROOT_DIR, '.env') };
  }
  throw new Error(`Ambiente inválido "${envName}". Use --env=staging ou --env=production.`);
}

function loadEnvFile(filePath) {
  const vars = {};
  if (!fs.existsSync(filePath)) return vars;
  const content = fs.readFileSync(filePath, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    const value = line.slice(eq + 1).trim().replace(/^["']|["']$/g, '');
    if (key && value) vars[key] = value;
  }
  return vars;
}

function normalizePgConnectionString(rawUrl) {
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== 'postgres:' && parsed.protocol !== 'postgresql:') {
    throw new Error('URL de banco inválida: esperado postgresql:// ou postgres://.');
  }
  parsed.searchParams.delete('channel_binding');
  const sslMode = parsed.searchParams.get('sslmode');
  if (sslMode === 'require' || sslMode === null) {
    parsed.searchParams.set('sslmode', 'verify-full');
  }
  return parsed.toString();
}

function getDirectConnectionString(envFilePath) {
  const fileVars = loadEnvFile(envFilePath);
  const direct = process.env.DATABASE_URL_DIRECT || fileVars.DATABASE_URL_DIRECT || '';
  if (direct) return normalizePgConnectionString(direct);
  const pooled = process.env.DATABASE_URL || fileVars.DATABASE_URL || '';
  if (!pooled) {
    throw new Error(
      `DATABASE_URL ou DATABASE_URL_DIRECT não configurado em ${path.basename(envFilePath)}`,
    );
  }
  const u = new URL(pooled);
  if (u.hostname.includes('-pooler.')) {
    u.hostname = u.hostname.replace('-pooler.', '.');
  }
  return normalizePgConnectionString(u.toString());
}

function sha256Hex(text) {
  return crypto.createHash('sha256').update(text.replace(/\r\n/g, '\n'), 'utf8').digest('hex');
}

function listMigrationFiles() {
  if (!fs.existsSync(MIGRATIONS_DIR)) return [];
  return fs
    .readdirSync(MIGRATIONS_DIR)
    .filter((f) => /^\d+_.+\.sql$/.test(f) && !f.endsWith('.down.sql'))
    .sort();
}

async function ensureMigrationsTable(client) {
  await client.query(`
    CREATE TABLE IF NOT EXISTS likify_schema_migrations (
      filename text PRIMARY KEY,
      checksum text NOT NULL,
      applied_at timestamptz NOT NULL DEFAULT now()
    )
  `);
}

async function runStatus(client) {
  await ensureMigrationsTable(client);
  const appliedRes = await client.query(
    'SELECT filename, checksum, applied_at FROM likify_schema_migrations ORDER BY filename',
  );
  const applied = new Map(appliedRes.rows.map((r) => [r.filename, r]));
  const files = listMigrationFiles();

  console.log(`Migrations (${files.length} files):`);
  let pending = 0;
  for (const file of files) {
    const row = applied.get(file);
    if (row) {
      const content = fs.readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8');
      const status = row.checksum === sha256Hex(content) ? 'APPLIED' : 'CHECKSUM_MISMATCH';
      console.log(`  [${status}] ${file}`);
    } else {
      pending++;
      console.log(`  [PENDING] ${file}`);
    }
  }
  const rolesRes = await client.query(
    "SELECT rolname, rolbypassrls FROM pg_roles WHERE rolname IN ('likify_app', 'likify_resolver') ORDER BY rolname",
  );
  for (const name of ['likify_app', 'likify_resolver']) {
    const role = rolesRes.rows.find((r) => r.rolname === name);
    console.log(`Role ${name}: ${role ? `OK (bypassrls=${role.rolbypassrls})` : 'MISSING'}`);
  }
  console.log(`Pending: ${pending}`);
}

async function runMigrate(client) {
  await client.query('SELECT pg_advisory_lock($1)', [ADVISORY_LOCK_KEY]);
  try {
    await ensureMigrationsTable(client);
    const appliedRes = await client.query(
      'SELECT filename, checksum FROM likify_schema_migrations',
    );
    const applied = new Map(appliedRes.rows.map((r) => [r.filename, r.checksum]));
    const files = listMigrationFiles();

    let count = 0;
    for (const file of files) {
      const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8');
      const checksum = sha256Hex(sql);
      const prev = applied.get(file);
      if (prev) {
        if (prev !== checksum) {
          throw new Error(`Checksum divergente na migration já aplicada: ${file}`);
        }
        continue;
      }
      console.log(`Applying ${file}...`);
      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query(
          'INSERT INTO likify_schema_migrations (filename, checksum) VALUES ($1, $2)',
          [file, checksum],
        );
        await client.query('COMMIT');
        count++;
        console.log(`  Applied ${file}`);
      } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        throw err;
      }
    }
    console.log(`Migrations complete. Applied: ${count}`);
  } finally {
    await client.query('SELECT pg_advisory_unlock($1)', [ADVISORY_LOCK_KEY]).catch(() => {});
  }
}

async function runVerifyRls(client) {
  const userA = '11111111-1111-4111-8111-111111111111';
  const userB = '22222222-2222-4222-8222-222222222222';
  const pubA = 'AAAAAAAAAAAAAAAAAAAAAA';
  const pubB = 'BBBBBBBBBBBBBBBBBBBBBB';
  const checks = [];

  const assertCheck = (name, ok, detail = '') => {
    checks.push({ name, ok, detail });
    console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${name}${detail ? ` (${detail})` : ''}`);
  };

  await client.query('BEGIN');
  try {
    const linkA = crypto.randomUUID();
    const linkB = crypto.randomUUID();

    await client.query(
      `INSERT INTO likify_public_ids (public_id, entity_kind, entity_id, owner_user_id, status)
       VALUES ($1, 'dynamic_link', $2, $3, 'active'), ($4, 'dynamic_link', $5, $6, 'active')`,
      [pubA, linkA, userA, pubB, linkB, userB],
    );
    await client.query(
      `INSERT INTO likify_dynamic_links (id, public_id, owner_user_id, name, status)
       VALUES ($1, $2, $3, 'Link A', 'active'), ($4, $5, $6, 'Link B', 'active')`,
      [linkA, pubA, userA, linkB, pubB, userB],
    );
    const revA = (
      await client.query(
        `INSERT INTO likify_link_revisions (link_id, owner_user_id, rev_number, dest_type, dest_payload, actor_user_id)
         VALUES ($1, $2, 1, 'url', '{"url":"https://example.com/a"}'::jsonb, $2) RETURNING id`,
        [linkA, userA],
      )
    ).rows[0].id;
    await client.query('UPDATE likify_dynamic_links SET current_revision_id = $1 WHERE id = $2', [
      revA,
      linkA,
    ]);

    // Teste com likify_app
    await client.query('SET LOCAL ROLE likify_app');
    await client.query(`SELECT set_config('app.current_user_id', '', true)`);
    const anonCount = (await client.query('SELECT count(*)::int AS c FROM likify_dynamic_links'))
      .rows[0].c;
    assertCheck('anonymous_sees_zero_rows', anonCount === 0, `links=${anonCount}`);

    await client.query(`SELECT set_config('app.current_user_id', $1, true)`, [userA]);
    const ownRows = await client.query('SELECT id FROM likify_dynamic_links');
    assertCheck('owner_a_sees_only_own_links', ownRows.rows.length === 1);

    // Cross-update em B deve afetar 0 linhas
    const updB = await client.query(`UPDATE likify_dynamic_links SET name = 'X' WHERE id = $1`, [
      linkB,
    ]);
    assertCheck('cross_user_update_blocked', updB.rowCount === 0);

    // Cross-insert para B bloqueado
    let crossInsertBlocked = false;
    await client.query('SAVEPOINT sp_ins');
    try {
      await client.query(
        `INSERT INTO likify_public_ids (public_id, entity_kind, entity_id, owner_user_id)
         VALUES ('CCCCCCCCCCCCCCCCCCCCCC', 'dynamic_link', gen_random_uuid(), $1)`,
        [userB],
      );
    } catch (err) {
      crossInsertBlocked = err.code === '42501';
      await client.query('ROLLBACK TO SAVEPOINT sp_ins');
    }
    await client.query('RELEASE SAVEPOINT sp_ins');
    assertCheck('cross_user_insert_blocked', crossInsertBlocked);

    // Revisão imutável
    let revUpdateBlocked = false;
    await client.query('SAVEPOINT sp_rev');
    try {
      await client.query(`UPDATE likify_link_revisions SET rev_number = 99 WHERE id = $1`, [revA]);
    } catch {
      revUpdateBlocked = true;
      await client.query('ROLLBACK TO SAVEPOINT sp_rev');
    }
    await client.query('RELEASE SAVEPOINT sp_rev');
    assertCheck('revision_immutable', revUpdateBlocked);

    // Tombstone irreversível
    await client.query(
      `UPDATE likify_public_ids SET status = 'tombstone', deleted_at = now() WHERE public_id = $1`,
      [pubA],
    );
    let tombstoneReuseBlocked = false;
    await client.query('SAVEPOINT sp_tomb');
    try {
      await client.query(
        `UPDATE likify_public_ids SET status = 'active', deleted_at = NULL WHERE public_id = $1`,
        [pubA],
      );
    } catch (err) {
      tombstoneReuseBlocked = err.code === '23514';
      await client.query('ROLLBACK TO SAVEPOINT sp_tomb');
    }
    await client.query('RELEASE SAVEPOINT sp_tomb');
    assertCheck('tombstone_irreversible', tombstoneReuseBlocked);

    // Resolver role: pode ler público mas NÃO pode alterar likify_dynamic_links
    await client.query('RESET ROLE');
    await client.query('SET LOCAL ROLE likify_resolver');
    const resolved = await client.query(
      'SELECT public_id FROM likify_public_ids WHERE public_id = $1',
      [pubA],
    );
    assertCheck('resolver_can_read_public_id', resolved.rows.length === 1);

    let resolverWriteBlocked = false;
    await client.query('SAVEPOINT sp_res_write');
    try {
      await client.query(`UPDATE likify_dynamic_links SET name = 'Hack' WHERE id = $1`, [linkA]);
    } catch (err) {
      resolverWriteBlocked = err.code === '42501';
      await client.query('ROLLBACK TO SAVEPOINT sp_res_write');
    }
    await client.query('RELEASE SAVEPOINT sp_res_write');
    assertCheck('resolver_cannot_mutate_links', resolverWriteBlocked);

    // Verificar RLS das tabelas da migration 002 (se aplicadas)
    const hasProfiles = (
      await client.query("SELECT to_regclass('public.likify_profiles') AS tbl")
    ).rows[0]?.tbl;
    if (hasProfiles) {
      await client.query('RESET ROLE');
      const profA = crypto.randomUUID();
      const profB = crypto.randomUUID();
      const pubProfA = 'DDDDDDDDDDDDDDDDDDDDDD';
      const pubProfB = 'EEEEEEEEEEEEEEEEEEEEEE';
      await client.query(
        `INSERT INTO likify_public_ids (public_id, entity_kind, entity_id, owner_user_id, status)
         VALUES ($1, 'card', $2, $3, 'active'), ($4, 'card', $5, $6, 'active')`,
        [pubProfA, profA, userA, pubProfB, profB, userB],
      );
      await client.query(
        `INSERT INTO likify_profiles (id, public_id, owner_user_id, kind, status)
         VALUES ($1, $2, $3, 'card', 'active'), ($4, $5, $6, 'card', 'active')`,
        [profA, pubProfA, userA, profB, pubProfB, userB],
      );
      const revProfA = (
        await client.query(
          `INSERT INTO likify_profile_revisions (profile_id, owner_user_id, rev_number, data, actor_user_id)
           VALUES ($1, $2, 1, '{"name":"Marina"}'::jsonb, $2) RETURNING id`,
          [profA, userA],
        )
      ).rows[0].id;

      await client.query('SET LOCAL ROLE likify_app');
      await client.query(`SELECT set_config('app.current_user_id', $1, true)`, [userA]);
      const profRows = await client.query('SELECT id FROM likify_profiles');
      assertCheck('owner_a_sees_only_own_profiles', profRows.rows.length === 1);

      let profRevMutBlocked = false;
      await client.query('SAVEPOINT sp_prof_rev');
      try {
        await client.query(
          `UPDATE likify_profile_revisions SET rev_number = 9 WHERE id = $1`,
          [revProfA],
        );
      } catch {
        profRevMutBlocked = true;
        await client.query('ROLLBACK TO SAVEPOINT sp_prof_rev');
      }
      await client.query('RELEASE SAVEPOINT sp_prof_rev');
      assertCheck('profile_revision_immutable', profRevMutBlocked);
    }

    const failed = checks.filter((c) => !c.ok);
    if (failed.length > 0) {
      throw new Error(`Falhas em verify-rls: ${failed.map((f) => f.name).join(', ')}`);
    }
  } finally {
    await client.query('ROLLBACK').catch(() => {});
  }
}

async function main() {
  const command = process.argv[2] || 'status';
  const target = resolveTargetEnv(process.argv.slice(3));
  const connStr = getDirectConnectionString(target.filePath);
  const client = new Client({ connectionString: connStr });
  await client.connect();
  try {
    console.log(`Likify DB CLI (${command}) — ambiente: ${target.name}`);
    if (command === 'status') await runStatus(client);
    else if (command === 'migrate') await runMigrate(client);
    else if (command === 'verify-rls') await runVerifyRls(client);
    else throw new Error(`Comando desconhecido: ${command}`);
  } finally {
    await client.end().catch(() => {});
  }
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
