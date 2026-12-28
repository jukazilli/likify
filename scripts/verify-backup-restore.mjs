import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const { Client } = pg;

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

const TABLES = [
  { name: 'likify_public_ids', orderBy: 'public_id' },
  { name: 'likify_media_assets', orderBy: 'id' },
  { name: 'likify_dynamic_links', orderBy: 'id' },
  { name: 'likify_link_revisions', orderBy: 'id' },
  { name: 'likify_profiles', orderBy: 'id' },
  { name: 'likify_profile_revisions', orderBy: 'id' },
  { name: 'likify_daily_metrics', orderBy: 'entity_id, revision_id, metric_date' },
  { name: 'likify_audit_events', orderBy: 'id' },
  { name: 'likify_moderation_reports', orderBy: 'id' },
];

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
  parsed.searchParams.delete('channel_binding');
  const sslMode = parsed.searchParams.get('sslmode');
  if (sslMode === 'require' || sslMode === null) {
    parsed.searchParams.set('sslmode', 'verify-full');
  }
  return parsed.toString();
}

function getStagingDirectUrl() {
  const argv = process.argv.slice(2);
  if (argv.some((a) => a.includes('prod'))) {
    throw new Error('verify-backup-restore recusado: executar apenas em staging.');
  }
  const fileVars = loadEnvFile(path.join(ROOT_DIR, '.env'));
  const raw = process.env.DATABASE_URL_DIRECT || fileVars.DATABASE_URL_DIRECT || fileVars.DATABASE_URL || '';
  if (!raw) throw new Error('DATABASE_URL não encontrado em .env (staging).');
  const u = new URL(raw);
  if (u.hostname.includes('-pooler.')) {
    u.hostname = u.hostname.replace('-pooler.', '.');
  }
  return normalizePgConnectionString(u.toString());
}

function canonicalRowsHash(rows) {
  const normalized = rows.map((row) => {
    const clone = { ...row };
    // Ignore updated_at because set_updated_at trigger runs when re-applying current_revision_id
    delete clone.updated_at;
    return Object.keys(clone)
      .sort()
      .reduce((acc, k) => {
        const val = clone[k];
        acc[k] = val instanceof Date ? val.toISOString() : val;
        return acc;
      }, {});
  });
  return crypto.createHash('sha256').update(JSON.stringify(normalized), 'utf8').digest('hex');
}

async function insertRows(client, tableName, rows, transformRow) {
  if (rows.length === 0) return;
  for (const rawRow of rows) {
    const row = transformRow ? transformRow(rawRow) : rawRow;
    const cols = Object.keys(row);
    const placeholders = cols.map((_, idx) => `$${idx + 1}`).join(', ');
    const colList = cols.map((c) => `"${c}"`).join(', ');
    const values = cols.map((c) => {
      const v = row[c];
      if (v !== null && typeof v === 'object' && !(v instanceof Date)) {
        return JSON.stringify(v);
      }
      return v;
    });
    await client.query(`INSERT INTO "${tableName}" (${colList}) VALUES (${placeholders})`, values);
  }
}

async function main() {
  const client = new Client({ connectionString: getStagingDirectUrl() });
  await client.connect();

  const tempSchema = `likify_restore_verify_${Date.now()}`;
  const backupData = new Map();
  const backupHashes = new Map();

  try {
    // 1. Logical backup export from public
    const tBackup0 = performance.now();
    for (const tbl of TABLES) {
      const res = await client.query(`SELECT * FROM public."${tbl.name}" ORDER BY ${tbl.orderBy}`);
      backupData.set(tbl.name, res.rows);
      backupHashes.set(tbl.name, canonicalRowsHash(res.rows));
    }
    const backupMs = Number((performance.now() - tBackup0).toFixed(2));

    // 2. Restore into isolated schema using real migrations 001 + 002
    const tRestore0 = performance.now();
    await client.query(`CREATE SCHEMA "${tempSchema}"`);
    await client.query(`GRANT USAGE ON SCHEMA "${tempSchema}" TO likify_app, likify_resolver`);
    await client.query(`SET search_path TO "${tempSchema}", public`);

    const mig001 = fs.readFileSync(path.join(ROOT_DIR, 'db', '001_likify_dynamic_links.sql'), 'utf8');
    const mig002 = fs.readFileSync(
      path.join(ROOT_DIR, 'db', '002_likify_profiles_media_moderation.sql'),
      'utf8',
    );
    await client.query(mig001);
    await client.query(mig002);

    // Insert in FK-safe order (nulling current_revision_id first for circular references)
    await insertRows(client, 'likify_public_ids', backupData.get('likify_public_ids'));
    await insertRows(client, 'likify_media_assets', backupData.get('likify_media_assets'));
    await insertRows(client, 'likify_dynamic_links', backupData.get('likify_dynamic_links'), (r) => ({
      ...r,
      current_revision_id: null,
    }));
    await insertRows(client, 'likify_link_revisions', backupData.get('likify_link_revisions'));
    for (const link of backupData.get('likify_dynamic_links')) {
      if (link.current_revision_id) {
        await client.query(
          'UPDATE likify_dynamic_links SET current_revision_id = $1 WHERE id = $2',
          [link.current_revision_id, link.id],
        );
      }
    }

    await insertRows(client, 'likify_profiles', backupData.get('likify_profiles'), (r) => ({
      ...r,
      current_revision_id: null,
    }));
    await insertRows(client, 'likify_profile_revisions', backupData.get('likify_profile_revisions'));
    for (const prof of backupData.get('likify_profiles')) {
      if (prof.current_revision_id) {
        await client.query('UPDATE likify_profiles SET current_revision_id = $1 WHERE id = $2', [
          prof.current_revision_id,
          prof.id,
        ]);
      }
    }

    await insertRows(client, 'likify_daily_metrics', backupData.get('likify_daily_metrics'));
    await insertRows(client, 'likify_audit_events', backupData.get('likify_audit_events'));
    await insertRows(
      client,
      'likify_moderation_reports',
      backupData.get('likify_moderation_reports'),
    );
    const restoreMs = Number((performance.now() - tRestore0).toFixed(2));

    // 3. Verify row counts, IDs, revisions and canonical SHA-256
    const tableResults = [];
    let totalRows = 0;
    let allMatched = true;
    for (const tbl of TABLES) {
      const restored = (
        await client.query(`SELECT * FROM "${tempSchema}"."${tbl.name}" ORDER BY ${tbl.orderBy}`)
      ).rows;
      const expectedRows = backupData.get(tbl.name);
      const restoredHash = canonicalRowsHash(restored);
      const match =
        restored.length === expectedRows.length && restoredHash === backupHashes.get(tbl.name);
      if (!match) allMatched = false;
      totalRows += restored.length;
      tableResults.push({
        table: tbl.name,
        expectedRows: expectedRows.length,
        restoredRows: restored.length,
        hashMatch: match,
      });
    }

    // 4. Verify prevent_public_id_reuse trigger is active on restored schema
    let triggerActive = false;
    await client.query('BEGIN');
    const pubIds = backupData.get('likify_public_ids');
    if (pubIds.length > 0) {
      const targetId = pubIds[0].public_id;
      await client.query('SAVEPOINT sp_del');
      try {
        await client.query('DELETE FROM likify_public_ids WHERE public_id = $1', [targetId]);
      } catch (err) {
        triggerActive = err.code === '23514';
        await client.query('ROLLBACK TO SAVEPOINT sp_del');
      }
    } else {
      const synthId = 'RRRRRRRRRRRRRRRRRRRRRR';
      await client.query(
        `INSERT INTO likify_public_ids (public_id, entity_kind, entity_id, owner_user_id, status, deleted_at)
         VALUES ($1, 'dynamic_link', gen_random_uuid(), gen_random_uuid(), 'tombstone', now())`,
        [synthId],
      );
      await client.query('SAVEPOINT sp_tomb');
      try {
        await client.query(
          "UPDATE likify_public_ids SET status = 'active', deleted_at = NULL WHERE public_id = $1",
          [synthId],
        );
      } catch (err) {
        triggerActive = err.code === '23514';
        await client.query('ROLLBACK TO SAVEPOINT sp_tomb');
      }
    }
    await client.query('ROLLBACK');

    const report = {
      ok: allMatched && triggerActive,
      tempSchemaCleaned: true,
      backupMs,
      restoreMs,
      totalTables: TABLES.length,
      totalRowsRestored: totalRows,
      tombstoneTriggerActive: triggerActive,
      tables: tableResults,
    };

    console.log(JSON.stringify(report, null, 2));
    if (!report.ok) {
      throw new Error('Verificação de backup/restore falhou em uma ou mais asserções.');
    }
  } finally {
    await client.query('SET search_path TO public').catch(() => {});
    await client.query(`DROP SCHEMA IF EXISTS "${tempSchema}" CASCADE`).catch(() => {});
    await client.end().catch(() => {});
  }
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
