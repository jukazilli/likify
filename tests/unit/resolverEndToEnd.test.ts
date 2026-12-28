import crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';
import jsQR from 'jsqr';
import { PNG } from 'pngjs';
import worker from '../../worker/index';
import { SESSION_COOKIE_NAME } from '../../worker/auth';
import { generateQrPngBuffer } from '../../src/domain/qr';
import { InMemoryLinksStore } from '../helpers/inMemoryLinksStore';

const ORIGIN = 'https://likify.satortenet.com';
const USER_A = '11111111-1111-4111-8111-111111111111';
const TOKEN_A = 'a'.repeat(40);
const MOBILE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15';

function sha256(bytes: Uint8Array): string {
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

function decodePngQr(pngBytes: Uint8Array): string {
  const png = PNG.sync.read(Buffer.from(pngBytes));
  const decoded = jsQR(new Uint8ClampedArray(png.data), png.width, png.height);
  if (!decoded) throw new Error('Falha ao decodificar QR Code.');
  return decoded.data;
}

describe('Likify Resolver /q/:publicId — Full Dynamic QR Lifecycle', () => {
  it('keeps the exact same QR PNG bytes across A -> B -> XSS text -> WhatsApp -> rollback A', async () => {
    const store = new InMemoryLinksStore();
    const env = {
      ASSETS: { fetch: async () => new Response('ok', { status: 200 }) },
      __store: store,
      ACCOUNT_SERVICE: {
        fetch: async () =>
          new Response(
            JSON.stringify({
              authenticated: true,
              hasActiveEntitlement: false,
              user: { id: USER_A, email: 'a@exemplo.com', emailVerified: true, displayName: 'A' },
            }),
          ),
      },
    };

    // 1. Publish dynamic QR pointing to Menu A
    const createRes = await worker.fetch(
      new Request(`${ORIGIN}/api/v1/links`, {
        method: 'POST',
        headers: {
          Origin: ORIGIN,
          'Content-Type': 'application/json',
          Cookie: `${SESSION_COOKIE_NAME}=${TOKEN_A}`,
        },
        body: JSON.stringify({
          name: 'Cardápio das mesas',
          qrColor: '#4f46e5',
          destination: { type: 'url', url: 'https://example.com/cardapio-a' },
        }),
      }),
      env,
    );
    expect(createRes.status).toBe(201);
    const { link } = (await createRes.json()) as {
      link: {
        id: string;
        publicId: string;
        canonicalUrl: string;
        version: number;
        currentRevisionId: string;
      };
    };

    // 2. Render PNG once ("printed on paper") and record SHA-256
    const printedPng = await generateQrPngBuffer(link.canonicalUrl, {
      color: '#4f46e5',
      ecLevel: 'M',
      width: 900,
    });
    const printedHash = sha256(printedPng);
    const decodedUrl = decodePngQr(printedPng);
    expect(decodedUrl).toBe(link.canonicalUrl);

    // 3. Scan Menu A (with tampered query string ?url=evil — must be ignored!)
    const scanA = await worker.fetch(
      new Request(`${decodedUrl}?url=https://evil.example`, {
        headers: { 'User-Agent': MOBILE_UA },
      }),
      env,
    );
    expect(scanA.status).toBe(302);
    expect(scanA.headers.get('Location')).toBe('https://example.com/cardapio-a');
    expect(scanA.headers.get('Cache-Control')).toContain('no-store');

    // 4. Update to Menu B (same printed PNG!)
    const updB = await worker.fetch(
      new Request(`${ORIGIN}/api/v1/links/${link.id}/destination`, {
        method: 'PUT',
        headers: {
          Origin: ORIGIN,
          'Content-Type': 'application/json',
          Cookie: `${SESSION_COOKIE_NAME}=${TOKEN_A}`,
        },
        body: JSON.stringify({
          expectedVersion: link.version,
          destination: { type: 'url', url: 'https://example.com/cardapio-b' },
        }),
      }),
      env,
    );
    expect(updB.status).toBe(200);
    const afterB = (await updB.json()) as { link: { version: number } };
    const scanB = await worker.fetch(
      new Request(decodedUrl, { headers: { 'User-Agent': MOBILE_UA } }),
      env,
    );
    expect(scanB.status).toBe(302);
    expect(scanB.headers.get('Location')).toBe('https://example.com/cardapio-b');

    // 5. Update to UTF-8 text containing XSS attempt — must escape HTML
    const updText = await worker.fetch(
      new Request(`${ORIGIN}/api/v1/links/${link.id}/destination`, {
        method: 'PUT',
        headers: {
          Origin: ORIGIN,
          'Content-Type': 'application/json',
          Cookie: `${SESSION_COOKIE_NAME}=${TOKEN_A}`,
        },
        body: JSON.stringify({
          expectedVersion: afterB.link.version,
          destination: { type: 'text', text: 'Promoção <script>alert(1)</script> café!' },
        }),
      }),
      env,
    );
    const afterText = (await updText.json()) as { link: { version: number } };
    const scanText = await worker.fetch(
      new Request(decodedUrl, { headers: { 'User-Agent': MOBILE_UA } }),
      env,
    );
    expect(scanText.status).toBe(200);
    const html = await scanText.text();
    expect(html).not.toContain('<script>alert(1)</script>');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');

    // 6. Update to WhatsApp
    const updWa = await worker.fetch(
      new Request(`${ORIGIN}/api/v1/links/${link.id}/destination`, {
        method: 'PUT',
        headers: {
          Origin: ORIGIN,
          'Content-Type': 'application/json',
          Cookie: `${SESSION_COOKIE_NAME}=${TOKEN_A}`,
        },
        body: JSON.stringify({
          expectedVersion: afterText.link.version,
          destination: { type: 'whatsapp', phone: '+5547999991234', message: 'Oi!' },
        }),
      }),
      env,
    );
    const afterWa = (await updWa.json()) as { link: { version: number } };
    const scanWa = await worker.fetch(
      new Request(decodedUrl, { headers: { 'User-Agent': MOBILE_UA } }),
      env,
    );
    expect(scanWa.status).toBe(302);
    expect(scanWa.headers.get('Location')).toBe('https://wa.me/5547999991234?text=Oi!');

    // 7. Rollback to original Menu A revision
    const rollbackRes = await worker.fetch(
      new Request(`${ORIGIN}/api/v1/links/${link.id}/restore`, {
        method: 'POST',
        headers: {
          Origin: ORIGIN,
          'Content-Type': 'application/json',
          Cookie: `${SESSION_COOKIE_NAME}=${TOKEN_A}`,
        },
        body: JSON.stringify({
          revisionId: link.currentRevisionId,
          expectedVersion: afterWa.link.version,
        }),
      }),
      env,
    );
    expect(rollbackRes.status).toBe(200);
    const scanRollback = await worker.fetch(
      new Request(decodedUrl, { headers: { 'User-Agent': MOBILE_UA } }),
      env,
    );
    expect(scanRollback.status).toBe(302);
    expect(scanRollback.headers.get('Location')).toBe('https://example.com/cardapio-a');

    // Confirm the original printed PNG bytes never changed
    expect(sha256(printedPng)).toBe(printedHash);

    // 8. HEAD & WhatsApp bot prefetch must NOT count as metrics; analytics failure must NOT break 302
    const metricsBefore = Array.from(store.dailyMetrics.values()).reduce((a, b) => a + b, 0);
    await worker.fetch(
      new Request(decodedUrl, { method: 'HEAD', headers: { 'User-Agent': MOBILE_UA } }),
      env,
    );
    await worker.fetch(
      new Request(decodedUrl, { headers: { 'User-Agent': 'WhatsApp/2.23.20 A' } }),
      env,
    );
    const metricsAfterBots = Array.from(store.dailyMetrics.values()).reduce((a, b) => a + b, 0);
    expect(metricsAfterBots).toBe(metricsBefore);

    store.failMetrics = true;
    const scanMetricsDown = await worker.fetch(
      new Request(decodedUrl, { headers: { 'User-Agent': MOBILE_UA } }),
      env,
    );
    expect(scanMetricsDown.status).toBe(302);
    store.failMetrics = false;

    // 9. Pause -> 423 (never leaks destination), Delete -> 410 tombstone, Not found -> 404, DB down -> 503
    await worker.fetch(
      new Request(`${ORIGIN}/api/v1/links/${link.id}/pause`, {
        method: 'POST',
        headers: { Origin: ORIGIN, Cookie: `${SESSION_COOKIE_NAME}=${TOKEN_A}` },
      }),
      env,
    );
    const scanPaused = await worker.fetch(
      new Request(decodedUrl, { headers: { 'User-Agent': MOBILE_UA } }),
      env,
    );
    expect(scanPaused.status).toBe(423);
    expect(await scanPaused.text()).not.toContain('cardapio-a');

    await worker.fetch(
      new Request(`${ORIGIN}/api/v1/links/${link.id}`, {
        method: 'DELETE',
        headers: { Origin: ORIGIN, Cookie: `${SESSION_COOKIE_NAME}=${TOKEN_A}` },
      }),
      env,
    );
    const scanDeleted = await worker.fetch(
      new Request(decodedUrl, { headers: { 'User-Agent': MOBILE_UA } }),
      env,
    );
    expect(scanDeleted.status).toBe(410);

    const scanMissing = await worker.fetch(new Request(`${ORIGIN}/q/ZZZZZZZZZZZZZZZZZZZZZZ`), env);
    expect(scanMissing.status).toBe(404);

    store.failNextDbOp = true;
    const scanDbDown = await worker.fetch(new Request(decodedUrl), env);
    expect(scanDbDown.status).toBe(503);
  });
});
