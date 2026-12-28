import { isUuid, type AuthUser } from '../src/domain/links';

export const SESSION_COOKIE_NAME = '__Host-satortenet_session';
export const OIDC_COOKIE_NAME = '__Host-satortenet_likify_oidc';
const DEFAULT_ACCOUNT_URL = 'https://account.satortenet.com';
const DEFAULT_SESSION_TTL = 60 * 60 * 24 * 7;

export interface ServiceBinding {
  fetch(input: string | URL | Request, init?: RequestInit): Promise<Response>;
}

export interface AuthEnv {
  readonly ACCOUNT_SERVICE?: ServiceBinding;
  readonly PRODUCT_ID?: string;
  readonly ACCOUNT_URL?: string;
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
}

export function generateOpaqueToken(byteLength = 32): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return toBase64Url(bytes);
}

export async function sha256Base64Url(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return toBase64Url(new Uint8Array(digest));
}

export function constantTimeEqual(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const ba = enc.encode(a);
  const bb = enc.encode(b);
  if (ba.byteLength !== bb.byteLength) return false;
  let diff = 0;
  for (let i = 0; i < ba.byteLength; i += 1) {
    diff |= (ba[i] ?? 0) ^ (bb[i] ?? 0);
  }
  return diff === 0;
}

export function readCookie(request: Request, name: string): string | null {
  const header = request.headers.get('Cookie');
  if (!header) return null;
  const prefix = `${name}=`;
  for (const part of header.split(';')) {
    const trimmed = part.trim();
    if (trimmed.startsWith(prefix)) {
      return trimmed.slice(prefix.length);
    }
  }
  return null;
}

function hasControlChars(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) {
      return true;
    }
  }
  return false;
}

export function sanitizeReturnTo(raw: string | null | undefined): string {
  if (!raw || typeof raw !== 'string') return '/painel';
  const trimmed = raw.trim();
  if (
    !trimmed.startsWith('/') ||
    trimmed.startsWith('//') ||
    trimmed.includes('://') ||
    trimmed.includes('\\') ||
    hasControlChars(trimmed) ||
    trimmed === '/api' ||
    trimmed.startsWith('/api/')
  ) {
    return '/painel';
  }
  return trimmed.slice(0, 200);
}

export function assertSameOrigin(
  request: Request,
  requestUrl: URL,
  jsonFn: (payload: unknown, status?: number) => Response,
): Response | null {
  const origin = request.headers.get('Origin');
  if (origin !== null) {
    return origin === requestUrl.origin
      ? null
      : jsonFn({ error: 'Origem da requisição não autorizada.' }, 403);
  }
  const secFetchSite = request.headers.get('Sec-Fetch-Site');
  if (secFetchSite === 'same-origin') {
    return null;
  }
  return jsonFn({ error: 'Origem da requisição não autorizada.' }, 403);
}

/**
 * Verifies the host-only session against satortenet-account via Service Binding.
 * Likify is a free product: never gates access on hasActiveEntitlement.
 */
export async function verifySession(request: Request, env: AuthEnv): Promise<AuthUser | null> {
  const token = readCookie(request, SESSION_COOKIE_NAME);
  if (!token || token.length < 32 || !env.ACCOUNT_SERVICE) {
    return null;
  }
  try {
    const res = await env.ACCOUNT_SERVICE.fetch(
      'https://account.internal/api/v1/internal/sessions/verify',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          productId: env.PRODUCT_ID ?? 'likify',
          token,
        }),
      },
    );
    if (!res.ok) return null;
    const data = (await res.json()) as { authenticated?: boolean; user?: AuthUser | null };
    if (!data.authenticated || !data.user?.id || !isUuid(data.user.id)) return null;
    return data.user;
  } catch {
    return null;
  }
}

export async function handleSsoLogin(
  requestUrl: URL,
  env: AuthEnv,
  privateHeaders: Readonly<Record<string, string>>,
): Promise<Response> {
  if (!env.ACCOUNT_SERVICE) {
    return new Response(null, {
      status: 302,
      headers: {
        ...privateHeaders,
        Location: '/entrar?auth=unavailable',
      },
    });
  }
  const accountUrl = (env.ACCOUNT_URL ?? DEFAULT_ACCOUNT_URL).replace(/\/+$/, '');
  const state = generateOpaqueToken(24);
  const verifier = generateOpaqueToken(32);
  const challenge = await sha256Base64Url(verifier);
  const redirectUri = `${requestUrl.origin}/api/v1/auth/sso/callback`;
  const returnTo = sanitizeReturnTo(requestUrl.searchParams.get('returnTo'));

  const authUrl = new URL(`${accountUrl}/entrar`);
  authUrl.searchParams.set('client_id', env.PRODUCT_ID ?? 'likify');
  authUrl.searchParams.set('redirect_uri', redirectUri);
  authUrl.searchParams.set('code_challenge', challenge);
  authUrl.searchParams.set('state', state);

  const oidcPayload = encodeURIComponent(JSON.stringify({ state, verifier, returnTo }));
  return new Response(null, {
    status: 302,
    headers: {
      ...privateHeaders,
      Location: authUrl.toString(),
      'Set-Cookie': `${OIDC_COOKIE_NAME}=${oidcPayload}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=600`,
    },
  });
}

export async function handleSsoCallback(
  request: Request,
  requestUrl: URL,
  env: AuthEnv,
  privateHeaders: Readonly<Record<string, string>>,
): Promise<Response> {
  const clearOidc = `${OIDC_COOKIE_NAME}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;
  const code = requestUrl.searchParams.get('code') ?? '';
  const state = requestUrl.searchParams.get('state') ?? '';
  const rawCookie = readCookie(request, OIDC_COOKIE_NAME);

  if (!code || !state || !rawCookie || !env.ACCOUNT_SERVICE) {
    return new Response(null, {
      status: 302,
      headers: { ...privateHeaders, Location: '/entrar?auth=error', 'Set-Cookie': clearOidc },
    });
  }

  let parsed: { state?: string; verifier?: string; returnTo?: string };
  try {
    parsed = JSON.parse(decodeURIComponent(rawCookie)) as {
      state?: string;
      verifier?: string;
      returnTo?: string;
    };
  } catch {
    return new Response(null, {
      status: 302,
      headers: { ...privateHeaders, Location: '/entrar?auth=error', 'Set-Cookie': clearOidc },
    });
  }

  if (!parsed.state || !parsed.verifier || !constantTimeEqual(parsed.state, state)) {
    return new Response(null, {
      status: 302,
      headers: {
        ...privateHeaders,
        Location: '/entrar?auth=state_mismatch',
        'Set-Cookie': clearOidc,
      },
    });
  }

  let exchanged: { sessionToken?: string; expiresIn?: number };
  try {
    const exchangeRes = await env.ACCOUNT_SERVICE.fetch(
      'https://account.internal/api/v1/internal/sessions/exchange',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          code,
          codeVerifier: parsed.verifier,
          clientId: env.PRODUCT_ID ?? 'likify',
          redirectUri: `${requestUrl.origin}/api/v1/auth/sso/callback`,
        }),
      },
    );
    if (!exchangeRes.ok) {
      return new Response(null, {
        status: 302,
        headers: {
          ...privateHeaders,
          Location: '/entrar?auth=exchange_failed',
          'Set-Cookie': clearOidc,
        },
      });
    }
    exchanged = (await exchangeRes.json()) as { sessionToken?: string; expiresIn?: number };
  } catch {
    return new Response(null, {
      status: 302,
      headers: {
        ...privateHeaders,
        Location: '/entrar?auth=exchange_failed',
        'Set-Cookie': clearOidc,
      },
    });
  }

  if (!exchanged.sessionToken) {
    return new Response(null, {
      status: 302,
      headers: {
        ...privateHeaders,
        Location: '/entrar?auth=invalid_session',
        'Set-Cookie': clearOidc,
      },
    });
  }

  const ttl = Math.max(60, Number(exchanged.expiresIn ?? DEFAULT_SESSION_TTL));
  const target = sanitizeReturnTo(parsed.returnTo);
  const headers = new Headers(privateHeaders);
  headers.set('Location', target);
  headers.append('Set-Cookie', clearOidc);
  headers.append(
    'Set-Cookie',
    `${SESSION_COOKIE_NAME}=${exchanged.sessionToken}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${ttl}`,
  );
  return new Response(null, { status: 302, headers });
}

export async function handleAuthMe(
  request: Request,
  env: AuthEnv,
  jsonFn: (payload: unknown, status?: number) => Response,
): Promise<Response> {
  if (!env.ACCOUNT_SERVICE) {
    return jsonFn({
      authenticated: false,
      ssoConfigured: false,
      user: null,
    });
  }
  const user = await verifySession(request, env);
  if (!user) {
    return jsonFn({
      authenticated: false,
      ssoConfigured: true,
      user: null,
    });
  }
  return jsonFn({
    authenticated: true,
    ssoConfigured: true,
    user,
  });
}

export async function handleAuthLogout(
  request: Request,
  requestUrl: URL,
  env: AuthEnv,
  jsonFn: (
    payload: unknown,
    status?: number,
    extraHeaders?: Readonly<Record<string, string>>,
  ) => Response,
): Promise<Response> {
  const csrfErr = assertSameOrigin(request, requestUrl, jsonFn);
  if (csrfErr) return csrfErr;

  const token = readCookie(request, SESSION_COOKIE_NAME);
  if (token && env.ACCOUNT_SERVICE) {
    await env.ACCOUNT_SERVICE.fetch('https://account.internal/api/v1/internal/sessions/revoke', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ productId: env.PRODUCT_ID ?? 'likify', token }),
    }).catch(() => {});
  }

  return jsonFn({ ok: true }, 200, {
    'Set-Cookie': `${SESSION_COOKIE_NAME}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`,
  });
}
