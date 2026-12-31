import { describe, expect, it } from 'vitest';
import worker from '../../worker/index';

describe('Likify base worker', () => {
  const mockAssets = {
    fetch: async () =>
      new Response('<!doctype html><html><body>ok</body></html>', {
        status: 200,
        headers: { 'Content-Type': 'text/html; charset=utf-8' },
      }),
  };

  it('serves GET /api/v1/health with no-store and security headers', async () => {
    const res = await worker.fetch(new Request('https://likify.satortenet.com/api/v1/health'), {
      ASSETS: mockAssets,
      PRODUCT_ID: 'likify',
      ENV_NAME: 'test',
    });
    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    expect(res.headers.get('X-Robots-Tag')).toBe('noindex, nofollow');
    expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(res.headers.get('X-Frame-Options')).toBe('DENY');
    expect(res.headers.get('Content-Security-Policy')).toContain("default-src 'self'");

    const body = (await res.json()) as { ok: boolean; product: string; env: string };
    expect(body.ok).toBe(true);
    expect(body.product).toBe('likify');
    expect(body.env).toBe('test');
  });

  it('serves HEAD /api/v1/health with empty body', async () => {
    const res = await worker.fetch(
      new Request('https://likify.satortenet.com/api/v1/health', { method: 'HEAD' }),
      { ASSETS: mockAssets },
    );
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('');
  });

  it('attaches security headers to static asset responses', async () => {
    const res = await worker.fetch(new Request('https://likify.satortenet.com/'), {
      ASSETS: mockAssets,
    });
    expect(res.status).toBe(200);
    expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(res.headers.get('Referrer-Policy')).toBe('strict-origin-when-cross-origin');
    expect(res.headers.get('Content-Security-Policy')).toContain("frame-ancestors 'none'");
    expect(res.headers.get('Permissions-Policy')).toContain('camera=()');
  });

  it('allows same-origin camera only on /escanear', async () => {
    const scannerRes = await worker.fetch(new Request('https://likify.satortenet.com/escanear'), {
      ASSETS: mockAssets,
    });
    expect(scannerRes.status).toBe(200);
    expect(scannerRes.headers.get('Permissions-Policy')).toContain('camera=(self)');
    expect(scannerRes.headers.get('Permissions-Policy')).toContain('microphone=()');
    expect(scannerRes.headers.get('Permissions-Policy')).toContain('geolocation=()');
  });
});
