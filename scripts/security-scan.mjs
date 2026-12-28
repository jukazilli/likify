import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

const failures = [];
const passes = [];

function check(name, ok, detail = '') {
  if (ok) {
    passes.push({ name, detail });
    console.log(`[PASS] ${name}${detail ? ` — ${detail}` : ''}`);
  } else {
    failures.push({ name, detail });
    console.error(`[FAIL] ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

function getTrackedFiles() {
  const raw = execFileSync('git', ['ls-files'], { cwd: ROOT_DIR, encoding: 'utf8' });
  return raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
}

function isBinaryExt(filePath) {
  return /\.(png|jpe?g|webp|gif|ico|woff2?|ttf|eot|pdf|zip|gz)$/i.test(filePath);
}

// 1. Forbidden tracked env/key files
function checkTrackedFiles(files) {
  const forbidden = [];
  for (const file of files) {
    const base = path.basename(file);
    if (base === '.env.example') continue;
    if (
      /^\.env(\..+)?$/i.test(base) ||
      /\.(pem|key|p12|pfx)$/i.test(base)
    ) {
      forbidden.push(file);
    }
  }
  check(
    'tracked_secret_files',
    forbidden.length === 0,
    forbidden.length === 0 ? `${files.length} files inspected` : `Forbidden: ${forbidden.join(', ')}`,
  );
}

// 2. Secret pattern scan across tracked text files (excluding frozen R05 prototype binaries/docs)
function checkSecrets(files) {
  const secretPatterns = [
    { name: 'postgres_credentials', regex: /postgres(?:ql)?:\/\/([^:\s'"`]+):([^@\s'"`]+)@[^\s'"`]+/gi },
    { name: 'stripe_live_key', regex: /\bsk_live_[A-Za-z0-9]{16,}\b/g },
    { name: 'resend_key', regex: /\bre_[A-Za-z0-9_]{20,}\b/g },
    { name: 'private_key_block', regex: /-----BEGIN [A-Z ]*PRIVATE KEY-----/g },
    { name: 'github_pat', regex: /\b(?:ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/g },
  ];
  const placeholderUsers = new Set(['user', 'role', 'test_owner', 'usuario', 'postgres']);
  const placeholderPasswords = new Set([
    'password',
    'pw',
    'senha',
    'super_secret_pw',
    'secret',
    '***',
    'changeme',
    '<password>',
  ]);

  const hits = [];
  for (const file of files) {
    if (isBinaryExt(file) || file.startsWith('docs/design/prototypes/')) continue;
    const full = path.join(ROOT_DIR, file);
    if (!fs.existsSync(full)) continue;
    const content = fs.readFileSync(full, 'utf8');
    for (const pat of secretPatterns) {
      pat.regex.lastIndex = 0;
      let match;
      while ((match = pat.regex.exec(content)) !== null) {
        if (pat.name === 'postgres_credentials') {
          const user = String(match[1] ?? '').toLowerCase();
          const pass = String(match[2] ?? '').toLowerCase();
          if (
            placeholderUsers.has(user) ||
            placeholderPasswords.has(pass) ||
            pass.includes('${') ||
            pass.startsWith('<')
          ) {
            continue;
          }
        }
        hits.push(`${file} (${pat.name})`);
        break;
      }
    }
  }
  check(
    'secret_pattern_scan',
    hits.length === 0,
    hits.length === 0 ? '0 potential secrets found' : hits.join('; '),
  );
}

// 3. Mobile rule: every :hover in src/**/*.css MUST be inside @media (hover: hover)
function checkCssHoverGuard(files) {
  const cssFiles = files.filter((f) => f.startsWith('src/') && f.endsWith('.css'));
  const violations = [];

  for (const file of cssFiles) {
    const raw = fs.readFileSync(path.join(ROOT_DIR, file), 'utf8');
    // Strip block comments preserving newlines for line reporting
    const text = raw.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '));
    const lines = text.split('\n');
    let depth = 0;
    const mediaHoverDepths = [];

    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      if (/@media[^{]*\(\s*hover\s*:\s*hover\s*\)/i.test(line)) {
        mediaHoverDepths.push(depth + 1);
      }
      if (line.includes(':hover') && !/@media[^{]*hover\s*:/i.test(line)) {
        if (mediaHoverDepths.length === 0) {
          violations.push(`${file}:${i + 1}`);
        }
      }
      for (const ch of line) {
        if (ch === '{') {
          depth += 1;
        } else if (ch === '}') {
          depth = Math.max(0, depth - 1);
          while (mediaHoverDepths.length > 0 && depth < mediaHoverDepths[mediaHoverDepths.length - 1]) {
            mediaHoverDepths.pop();
          }
        }
      }
    }
  }
  check(
    'mobile_no_unguarded_hover',
    violations.length === 0,
    violations.length === 0
      ? `${cssFiles.length} CSS files clean`
      : `Unguarded :hover at ${violations.join(', ')}`,
  );
}

// 4. R05/R06 anti-regression invariants
function checkAntiRegressions(files) {
  const targets = files.filter(
    (f) =>
      (f.startsWith('src/') || f.startsWith('worker/') || f.startsWith('db/')) &&
      !isBinaryExt(f),
  );
  const bannedPatterns = [
    { name: 'fake_preview_url', regex: /\/q\/preview-/i },
    { name: 'demo_login', regex: /\bdemoLogin\b/ },
    { name: 'demo_continue_label', regex: /Continuar demonstração/i },
    { name: 'dangerous_html', regex: /\bdangerouslySetInnerHTML\b/ },
    { name: 'legacy_linka_identifier', regex: /\blinka\b/i },
    { name: 'ads_script', regex: /googlesyndication|adsbygoogle/i },
  ];

  const hits = [];
  for (const file of targets) {
    const content = fs.readFileSync(path.join(ROOT_DIR, file), 'utf8');
    for (const pat of bannedPatterns) {
      if (pat.regex.test(content)) {
        hits.push(`${file} (${pat.name})`);
      }
    }
  }

  // Ensure worker/resolver.ts never uses permanent 301/308 redirects for mutable destinations
  const resolverPath = path.join(ROOT_DIR, 'worker', 'resolver.ts');
  if (fs.existsSync(resolverPath)) {
    const resolverContent = fs.readFileSync(resolverPath, 'utf8');
    if (/\bstatus\s*:\s*(301|308)\b|Response\.redirect\([^)]*,\s*(301|308)\s*\)/.test(resolverContent)) {
      hits.push('worker/resolver.ts (permanent_redirect_301_or_308)');
    }
  }

  check(
    'r05_r06_anti_regressions',
    hits.length === 0,
    hits.length === 0
      ? `${targets.length} files clean (no preview URLs, demoLogin, legacy linka, ads, or 301/308)`
      : hits.join('; '),
  );
}

// 5. Frozen R05 prototype SHA-256 integrity
function checkFrozenPrototypeIntegrity() {
  const sumsPath = path.join(ROOT_DIR, 'PROTOTYPE_SHA256SUMS.txt');
  if (!fs.existsSync(sumsPath)) {
    check('r05_prototype_sha256', false, 'PROTOTYPE_SHA256SUMS.txt missing');
    return;
  }
  const lines = fs
    .readFileSync(sumsPath, 'utf8')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const mismatches = [];
  for (const line of lines) {
    const match = line.match(/^([a-f0-9]{64})\s+\*?(.+)$/i);
    if (!match) continue;
    const expected = match[1].toLowerCase();
    const relPath = match[2].trim();
    const fullPath = path.join(ROOT_DIR, relPath);
    if (!fs.existsSync(fullPath)) {
      mismatches.push(`MISSING:${relPath}`);
      continue;
    }
    let buf = fs.readFileSync(fullPath);
    if (/\.(html|css|js|txt)$/i.test(relPath)) {
      buf = Buffer.from(buf.toString('utf8').replace(/\r\n/g, '\n'), 'utf8');
    }
    const actual = crypto.createHash('sha256').update(buf).digest('hex');
    if (actual !== expected) {
      mismatches.push(`HASH_MISMATCH:${relPath}`);
    }
  }

  check(
    'r05_prototype_sha256',
    lines.length > 0 && mismatches.length === 0,
    mismatches.length === 0
      ? `${lines.length}/${lines.length} frozen files match SHA-256`
      : mismatches.join(', '),
  );
}

function main() {
  console.log('Likify Security & Invariant Scanner');
  const files = getTrackedFiles();
  checkTrackedFiles(files);
  checkSecrets(files);
  checkCssHoverGuard(files);
  checkAntiRegressions(files);
  checkFrozenPrototypeIntegrity();

  console.log(`\nSummary: ${passes.length} passed, ${failures.length} failed.`);
  if (failures.length > 0) {
    process.exit(1);
  }
}

main();
