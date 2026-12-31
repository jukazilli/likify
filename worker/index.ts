import {
  handleAuthLogout,
  handleAuthMe,
  handleSsoCallback,
  handleSsoLogin,
  type AuthEnv,
} from './auth';
import { checkDbHealth, type DbEnv } from './db';
import { handleLinksApi } from './linksApi';
import { PgLinksStore, type LinksStore } from './linksStore';
import { handleMediaServe, handleMediaUpload, type R2BucketLike } from './mediaApi';
import { handleSubmitReport } from './moderationApi';
import { handleProfilesApi } from './profilesApi';
import { PgProfilesStore, type ProfilesStore } from './profilesStore';
import { handlePublicProfile } from './publicProfile';
import { handlePublicResolver, type ExecutionContextLike } from './resolver';

export interface AssetsBinding {
  fetch(input: Request | URL | RequestInfo | string): Promise<Response>;
}

export interface LikifyEnv extends AuthEnv, DbEnv {
  readonly ASSETS: AssetsBinding;
  readonly MEDIA_BUCKET?: R2BucketLike;
  readonly PRODUCT_ID?: string;
  readonly ENV_NAME?: string;
  readonly __store?: LinksStore;
  readonly __profilesStore?: ProfilesStore;
}

const PRIVATE_PATHS = ['/painel', '/entrar', '/configuracoes'];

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

const SCANNER_SECURITY_HEADERS: Readonly<Record<string, string>> = {
  ...SECURITY_HEADERS,
  'Permissions-Policy': 'camera=(self), microphone=(), geolocation=()',
};

const PRIVATE_NOINDEX_HEADERS: Readonly<Record<string, string>> = {
  ...SECURITY_HEADERS,
  'Cache-Control': 'private, no-store',
  'X-Robots-Tag': 'noindex, nofollow',
  'Referrer-Policy': 'no-referrer',
};

function isPrivateRoute(pathname: string): boolean {
  if (pathname.startsWith('/api/')) return true;
  return PRIVATE_PATHS.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
}

function withHeaders(response: Response, headers: Readonly<Record<string, string>>): Response {
  const nextHeaders = new Headers(response.headers);
  for (const [key, value] of Object.entries(headers)) {
    nextHeaders.set(key, value);
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers: nextHeaders,
  });
}

function jsonResponse(
  payload: unknown,
  status = 200,
  extraHeaders: Readonly<Record<string, string>> = {},
): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...PRIVATE_NOINDEX_HEADERS,
      ...extraHeaders,
    },
  });
}

export default {
  async fetch(request: Request, env: LikifyEnv, ctx?: ExecutionContextLike): Promise<Response> {
    const url = new URL(request.url);
    const { pathname } = url;
    const method = request.method.toUpperCase();

    const store: LinksStore = env.__store ?? new PgLinksStore(env);
    const profilesStore: ProfilesStore = env.__profilesStore ?? new PgProfilesStore(env);

    // Public dynamic QR / short link resolver (isolated from SSO)
    if (pathname.startsWith('/q/')) {
      const publicId = pathname.slice('/q/'.length).replace(/\/+$/, '');
      return handlePublicResolver(request, publicId, store, ctx, profilesStore);
    }

    // Public digital card (/c/:publicId and /c/:publicId.vcf)
    if (pathname.startsWith('/c/')) {
      const rawId = pathname.slice('/c/'.length).replace(/\/+$/, '');
      return handlePublicProfile(request, 'card', rawId, profilesStore);
    }

    // Public bio links page (/p/:publicId)
    if (pathname.startsWith('/p/')) {
      const rawId = pathname.slice('/p/'.length).replace(/\/+$/, '');
      return handlePublicProfile(request, 'bio', rawId, profilesStore);
    }

    // Controlled media serving from private R2 bucket
    if (pathname.startsWith('/m/')) {
      const assetId = pathname.slice('/m/'.length).replace(/\/+$/, '');
      return handleMediaServe(assetId, profilesStore, env.MEDIA_BUCKET);
    }

    if (pathname === '/api/v1/health' && (method === 'GET' || method === 'HEAD')) {
      const health = await checkDbHealth(env);
      const payload = {
        ok: true,
        product: env.PRODUCT_ID ?? 'likify',
        slice: 'v1.0',
        env: env.ENV_NAME ?? 'local',
        db: health.db,
        likifyAppRole: health.likifyAppRole,
        ssoBound: Boolean(env.ACCOUNT_SERVICE),
        mediaBound: Boolean(env.MEDIA_BUCKET),
      };
      return new Response(method === 'HEAD' ? null : JSON.stringify(payload), {
        status: 200,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
          'X-Robots-Tag': 'noindex, nofollow',
          ...SECURITY_HEADERS,
        },
      });
    }

    if (pathname === '/api/v1/auth/sso/login' && method === 'GET') {
      return handleSsoLogin(url, env, PRIVATE_NOINDEX_HEADERS);
    }
    if (pathname === '/api/v1/auth/sso/callback' && method === 'GET') {
      return handleSsoCallback(request, url, env, PRIVATE_NOINDEX_HEADERS);
    }
    if (pathname === '/api/v1/auth/me' && method === 'GET') {
      return handleAuthMe(request, env, jsonResponse);
    }
    if (pathname === '/api/v1/auth/logout' && method === 'POST') {
      return handleAuthLogout(request, url, env, jsonResponse);
    }

    if (pathname === '/api/v1/media' && method === 'POST') {
      return handleMediaUpload(request, url, env, profilesStore, env.MEDIA_BUCKET, jsonResponse);
    }

    if (pathname === '/api/v1/reports' && method === 'POST') {
      return handleSubmitReport(request, url, profilesStore, jsonResponse);
    }

    const linksRes = await handleLinksApi({
      request,
      url,
      env,
      store,
      json: jsonResponse,
    });
    if (linksRes) return linksRes;

    const profilesRes = await handleProfilesApi({
      request,
      url,
      env,
      store: profilesStore,
      ...(env.MEDIA_BUCKET ? { mediaBucket: env.MEDIA_BUCKET } : {}),
      json: jsonResponse,
    });
    if (profilesRes) return profilesRes;

    const assetResponse = await env.ASSETS.fetch(request);
    const isScannerRoute = pathname === '/escanear' || pathname.startsWith('/escanear/');
    return withHeaders(
      assetResponse,
      isPrivateRoute(pathname)
        ? PRIVATE_NOINDEX_HEADERS
        : isScannerRoute
          ? SCANNER_SECURITY_HEADERS
          : SECURITY_HEADERS,
    );
  },
};
