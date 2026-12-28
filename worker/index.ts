export interface AssetsBinding {
  fetch(input: Request | URL | string): Promise<Response>;
}

export interface LikifyEnv {
  readonly ASSETS: AssetsBinding;
  readonly PRODUCT_ID?: string;
  readonly ENV_NAME?: string;
}

const SECURITY_HEADERS: Readonly<Record<string, string>> = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'X-Permitted-Cross-Domain-Policies': 'none',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
  'Content-Security-Policy':
    "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data: blob:; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'",
};

function withSecurityHeaders(
  response: Response,
  extraHeaders: Readonly<Record<string, string>> = {},
): Response {
  const nextHeaders = new Headers(response.headers);
  for (const [key, value] of Object.entries(SECURITY_HEADERS)) {
    nextHeaders.set(key, value);
  }
  for (const [key, value] of Object.entries(extraHeaders)) {
    nextHeaders.set(key, value);
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers: nextHeaders,
  });
}

export default {
  async fetch(request: Request, env: LikifyEnv): Promise<Response> {
    const url = new URL(request.url);
    const { pathname } = url;
    const { method } = request;

    if (pathname === '/api/v1/health' && (method === 'GET' || method === 'HEAD')) {
      const payload = {
        ok: true,
        product: env.PRODUCT_ID ?? 'likify',
        slice: 'fatia-1-base-qr-estatico',
        env: env.ENV_NAME ?? 'local',
      };
      const body = method === 'HEAD' ? null : JSON.stringify(payload);
      return new Response(body, {
        status: 200,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
          'X-Robots-Tag': 'noindex, nofollow',
          ...SECURITY_HEADERS,
        },
      });
    }

    const assetResponse = await env.ASSETS.fetch(request);
    return withSecurityHeaders(assetResponse);
  },
};
