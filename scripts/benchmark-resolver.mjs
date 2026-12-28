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

const DEFAULT_STAGING_URL = 'https://likify-staging.smkahrun01.workers.dev';
const BENCH_OWNER_ID = '00000000-0000-4000-8000-000000000099';
const TOTAL_LOAD_REQUESTS = 60;
const CONCURRENCY = 10;
const WARMUP_REQUESTS = 5;

function parseArgs(argv) {
  let baseUrl = DEFAULT_STAGING_URL;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--env=production' || arg === '--env=prod') {
      throw new Error('Benchmark recusado: nunca executar contra produção.');
    }
    if (arg.startsWith('--url=')) {
      baseUrl = arg.slice('--url='.length).trim().replace(/\/+$/, '');
    }
  }
  const parsed = new URL(baseUrl);
  if (parsed.hostname === 'likify.satortenet.com' || parsed.hostname.endsWith('.satortenet.com')) {
    throw new Error(`Benchmark recusado contra host de produção: ${parsed.hostname}`);
  }
  return baseUrl;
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
  parsed.searchParams.delete('channel_binding');
  const sslMode = parsed.searchParams.get('sslmode');
  if (sslMode === 'require' || sslMode === null) {
    parsed.searchParams.set('sslmode', 'verify-full');
  }
  return parsed.toString();
}

function getStagingDirectUrl() {
  const fileVars = loadEnvFile(path.join(ROOT_DIR, '.env'));
  const raw = process.env.DATABASE_URL_DIRECT || fileVars.DATABASE_URL_DIRECT || fileVars.DATABASE_URL || '';
  if (!raw) throw new Error('DATABASE_URL não encontrado em .env (staging).');
  const u = new URL(raw);
  if (u.hostname.includes('-pooler.')) {
    u.hostname = u.hostname.replace('-pooler.', '.');
  }
  return normalizePgConnectionString(u.toString());
}

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Number(sorted[idx].toFixed(2));
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function generatePublicId() {
  return crypto.randomBytes(16).toString('base64url');
}

async function timedFetch(url, init = {}) {
  const t0 = performance.now();
  const response = await fetch(url, {
    ...init,
    redirect: 'manual',
    headers: {
      'User-Agent': 'Mozilla/5.0 (LikifyBenchmark/1.0)',
      ...(init.headers || {}),
    },
  });
  const ms = performance.now() - t0;
  return { response, ms };
}

async function main() {
  const baseUrl = parseArgs(process.argv.slice(2));
  const client = new Client({ connectionString: getStagingDirectUrl() });
  await client.connect();

  const publicId = generatePublicId();
  const linkId = crypto.randomUUID();
  const report = {
    target: baseUrl,
    timestamp: new Date().toISOString(),
    publicId,
    checks: {},
    latencyMs: {},
    propagationMs: null,
    metricsCheck: null,
  };

  try {
    // 1. Health check
    const healthRes = await fetch(`${baseUrl}/api/v1/health`);
    const health = await healthRes.json();
    const healthOk =
      healthRes.status === 200 &&
      health.ok === true &&
      health.db === 'connected' &&
      health.ssoBound === true &&
      health.mediaBound === true;
    report.checks.health = { ok: healthOk, status: healthRes.status, body: health };
    if (!healthOk) throw new Error('Health check falhou em staging.');

    // 2. Seed synthetic link (Revision 1 -> A)
    await client.query('BEGIN');
    await client.query(
      `INSERT INTO likify_public_ids (public_id, entity_kind, entity_id, owner_user_id, status)
       VALUES ($1, 'dynamic_link', $2, $3, 'active')`,
      [publicId, linkId, BENCH_OWNER_ID],
    );
    await client.query(
      `INSERT INTO likify_dynamic_links (id, public_id, owner_user_id, name, status)
       VALUES ($1, $2, $3, 'Benchmark Staging', 'active')`,
      [linkId, publicId, BENCH_OWNER_ID],
    );
    const rev1Id = (
      await client.query(
        `INSERT INTO likify_link_revisions (link_id, owner_user_id, rev_number, dest_type, dest_payload, actor_user_id)
         VALUES ($1, $2, 1, 'url', $3::jsonb, $2) RETURNING id`,
        [linkId, BENCH_OWNER_ID, JSON.stringify({ url: 'https://example.com/likify-bench-a' })],
      )
    ).rows[0].id;
    await client.query('UPDATE likify_dynamic_links SET current_revision_id = $1 WHERE id = $2', [
      rev1Id,
      linkId,
    ]);
    await client.query('COMMIT');

    // 3. Query override tampering check
    const tamper = await timedFetch(`${baseUrl}/q/${publicId}?url=https://evil.example`);
    const tamperLoc = tamper.response.headers.get('location') || '';
    const tamperCc = tamper.response.headers.get('cache-control') || '';
    const tamperOk =
      tamper.response.status === 302 &&
      tamperLoc === 'https://example.com/likify-bench-a' &&
      tamperCc.toLowerCase().includes('no-store');
    report.checks.queryTamperingBlocked = {
      ok: tamperOk,
      status: tamper.response.status,
      location: tamperLoc,
      cacheControl: tamperCc,
    };
    if (!tamperOk) throw new Error('Falha na verificação de adulteração de query.');

    // 4. Warmup + concurrent load
    for (let i = 0; i < WARMUP_REQUESTS; i += 1) {
      const w = await timedFetch(`${baseUrl}/q/${publicId}`);
      await w.response.text();
    }

    const samples = [];
    let errors = 0;
    let all302 = true;
    let allNoStore = true;
    const batches = Math.ceil(TOTAL_LOAD_REQUESTS / CONCURRENCY);
    for (let b = 0; b < batches; b += 1) {
      const batchSize = Math.min(CONCURRENCY, TOTAL_LOAD_REQUESTS - b * CONCURRENCY);
      const promises = Array.from({ length: batchSize }, async () => {
        try {
          const { response, ms } = await timedFetch(`${baseUrl}/q/${publicId}`);
          await response.text();
          samples.push(ms);
          if (response.status !== 302) all302 = false;
          if (!(response.headers.get('cache-control') || '').toLowerCase().includes('no-store')) {
            allNoStore = false;
          }
          if (response.headers.get('location') !== 'https://example.com/likify-bench-a') {
            errors += 1;
          }
        } catch {
          errors += 1;
        }
      });
      await Promise.all(promises);
    }

    samples.sort((a, b) => a - b);
    report.latencyMs = {
      requests: TOTAL_LOAD_REQUESTS,
      concurrency: CONCURRENCY,
      errors,
      all302,
      allNoStore,
      min: Number((samples[0] ?? 0).toFixed(2)),
      p50: percentile(samples, 50),
      p95: percentile(samples, 95),
      p99: percentile(samples, 99),
      max: Number((samples[samples.length - 1] ?? 0).toFixed(2)),
    };
    if (errors > 0 || !all302 || !allNoStore) {
      throw new Error(`Falha no benchmark de carga: ${JSON.stringify(report.latencyMs)}`);
    }

    // 5. Propagation A -> B
    await client.query('BEGIN');
    const rev2Id = (
      await client.query(
        `INSERT INTO likify_link_revisions (link_id, owner_user_id, rev_number, dest_type, dest_payload, actor_user_id)
         VALUES ($1, $2, 2, 'url', $3::jsonb, $2) RETURNING id`,
        [linkId, BENCH_OWNER_ID, JSON.stringify({ url: 'https://example.com/likify-bench-b' })],
      )
    ).rows[0].id;
    await client.query(
      'UPDATE likify_dynamic_links SET current_revision_id = $1, version = 2 WHERE id = $2',
      [rev2Id, linkId],
    );
    await client.query('COMMIT');

    const propStart = performance.now();
    let propagated = false;
    while (performance.now() - propStart < 10_000) {
      const checkRes = await timedFetch(`${baseUrl}/q/${publicId}`);
      await checkRes.response.text();
      if (
        checkRes.response.status === 302 &&
        checkRes.response.headers.get('location') === 'https://example.com/likify-bench-b'
      ) {
        report.propagationMs = Number((performance.now() - propStart).toFixed(2));
        propagated = true;
        break;
      }
      await sleep(150);
    }
    report.checks.propagationAToB = { ok: propagated, propagationMs: report.propagationMs };
    if (!propagated || (report.propagationMs ?? 99999) > 5000) {
      throw new Error(`Propagação A->B falhou ou excedeu 5000ms: ${report.propagationMs}`);
    }

    // 6. Switch B -> Text with XSS payload
    await client.query('BEGIN');
    const rev3Id = (
      await client.query(
        `INSERT INTO likify_link_revisions (link_id, owner_user_id, rev_number, dest_type, dest_payload, actor_user_id)
         VALUES ($1, $2, 3, 'text', $3::jsonb, $2) RETURNING id`,
        [
          linkId,
          BENCH_OWNER_ID,
          JSON.stringify({ text: '<script>alert("xss")</script> Conteúdo seguro Likify' }),
        ],
      )
    ).rows[0].id;
    await client.query(
      'UPDATE likify_dynamic_links SET current_revision_id = $1, version = 3 WHERE id = $2',
      [rev3Id, linkId],
    );
    await client.query('COMMIT');

    const textCheck = await timedFetch(`${baseUrl}/q/${publicId}`);
    const textBody = await textCheck.response.text();
    const textCc = (textCheck.response.headers.get('cache-control') || '').toLowerCase();
    const textRobots = (textCheck.response.headers.get('x-robots-tag') || '').toLowerCase();
    const textOk =
      textCheck.response.status === 200 &&
      textCc.includes('no-store') &&
      textRobots.includes('noindex') &&
      textBody.includes('&lt;script&gt;') &&
      !textBody.includes('<script>alert') &&
      !textBody.includes('adsbygoogle');
    report.checks.textAndXssEscape = {
      ok: textOk,
      status: textCheck.response.status,
      cacheControl: textCc,
      xRobotsTag: textRobots,
    };
    if (!textOk) throw new Error('Falha na verificação de página de texto/XSS.');

    // 7. Metrics waitUntil drain + bot/HEAD/prefetch filtering
    await sleep(2000);
    const beforeHits = Number(
      (
        await client.query(
          'SELECT COALESCE(SUM(hits_count), 0)::bigint AS total FROM likify_daily_metrics WHERE entity_id = $1',
          [linkId],
        )
      ).rows[0].total,
    );
    await fetch(`${baseUrl}/q/${publicId}`, {
      method: 'HEAD',
      redirect: 'manual',
      headers: { 'User-Agent': 'Mozilla/5.0 (LikifyBenchmark/1.0)' },
    });
    await fetch(`${baseUrl}/q/${publicId}`, {
      redirect: 'manual',
      headers: { 'User-Agent': 'Googlebot/2.1 (+http://www.google.com/bot.html)' },
    });
    await fetch(`${baseUrl}/q/${publicId}`, {
      redirect: 'manual',
      headers: { 'User-Agent': 'WhatsApp/2.23.20 A' },
    });
    await fetch(`${baseUrl}/q/${publicId}`, {
      redirect: 'manual',
      headers: { 'User-Agent': 'Mozilla/5.0', 'Sec-Purpose': 'prefetch' },
    });
    await sleep(2000);
    const afterHits = Number(
      (
        await client.query(
          'SELECT COALESCE(SUM(hits_count), 0)::bigint AS total FROM likify_daily_metrics WHERE entity_id = $1',
          [linkId],
        )
      ).rows[0].total,
    );
    const metricsOk = beforeHits > 0 && afterHits === beforeHits;
    report.metricsCheck = { ok: metricsOk, beforeHits, afterHits };
    if (!metricsOk) {
      throw new Error(`Filtro de métricas falhou: before=${beforeHits}, after=${afterHits}`);
    }

    // 8. Paused -> 423 with no destination leak
    await client.query("UPDATE likify_dynamic_links SET status = 'paused' WHERE id = $1", [linkId]);
    const pausedRes = await timedFetch(`${baseUrl}/q/${publicId}`);
    const pausedBody = await pausedRes.response.text();
    const pausedOk =
      pausedRes.response.status === 423 &&
      !pausedBody.includes('example.com/likify-bench') &&
      !pausedBody.includes('Conteúdo seguro Likify');
    report.checks.pausedState = { ok: pausedOk, status: pausedRes.response.status };
    if (!pausedOk) throw new Error('Estado paused não retornou 423 seguro.');

    // 9. Deleted + tombstone -> 410 with no destination leak
    await client.query('BEGIN');
    await client.query(
      "UPDATE likify_dynamic_links SET status = 'deleted', deleted_at = now() WHERE id = $1",
      [linkId],
    );
    await client.query(
      "UPDATE likify_public_ids SET status = 'tombstone', deleted_at = now() WHERE public_id = $1",
      [publicId],
    );
    await client.query('COMMIT');
    const goneRes = await timedFetch(`${baseUrl}/q/${publicId}`);
    const goneBody = await goneRes.response.text();
    const goneOk =
      goneRes.response.status === 410 &&
      !goneBody.includes('example.com/likify-bench') &&
      !goneBody.includes('Conteúdo seguro Likify');
    report.checks.deletedTombstone = { ok: goneOk, status: goneRes.response.status };
    if (!goneOk) throw new Error('Estado deleted/tombstone não retornou 410 seguro.');

    // 10. Nonexistent -> 404
    const notFoundRes = await timedFetch(`${baseUrl}/q/ZzYyXxWwVvUuTtSsRrQqPp`);
    await notFoundRes.response.text();
    report.checks.notFoundState = {
      ok: notFoundRes.response.status === 404,
      status: notFoundRes.response.status,
    };
    if (notFoundRes.response.status !== 404) {
      throw new Error(`Esperado 404 para ID inexistente, recebido ${notFoundRes.response.status}`);
    }

    console.log(JSON.stringify(report, null, 2));
  } finally {
    // Ensure synthetic test link is always tombstoned if script errored midway
    await client
      .query(
        "UPDATE likify_dynamic_links SET status = 'deleted', deleted_at = COALESCE(deleted_at, now()) WHERE id = $1 AND status <> 'deleted'",
        [linkId],
      )
      .catch(() => {});
    await client
      .query(
        "UPDATE likify_public_ids SET status = 'tombstone', deleted_at = COALESCE(deleted_at, now()) WHERE public_id = $1 AND status <> 'tombstone'",
        [publicId],
      )
      .catch(() => {});
    await client.end().catch(() => {});
  }
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
