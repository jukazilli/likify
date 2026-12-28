import { describe, expect, it } from 'vitest';
import worker from '../../worker/index';
import {
  OIDC_COOKIE_NAME,
  sanitizeReturnTo,
  SESSION_COOKIE_NAME,
  sha256Base64Url,
} from '../../worker/auth';
import { InMemoryLinksStore } from '../helpers/inMemoryLinksStore';

const ORIGIN = 'https://likify.satortenet.com';
const USER_A = '11111111-1111-4111-8111-111111111111';
const VALID_TOKEN = 't'.repeat(40);

const mockAssets = {
  fetch: async () => new Response('ok', { status: 200 }),
};

describe('Likify SSO auth worker (SATORTENET_APP_CONTRACT v1.0)', () => {
  it('sanitizes returnTo against open redirects', () => {
    expect(sanitizeReturnTo('/gerador-qr-code?modo=dinamico')).toBe(
      '/gerador-qr-code?modo=dinamico',
    );
    expect(sanitizeReturnTo('https://evil.example')).toBe('/painel');
    expect(sanitizeReturnTo('//evil.example')).toBe('/painel');
    expect(sanitizeReturnTo('/\\evil.example')).toBe('/painel');
    expect(sanitizeReturnTo('/api/v1/links')).toBe('/painel');
  });

  it('initiates OIDC/PKCE S256 login with host-only transient cookie', async () => {
    const res = await worker.fetch(
      new Request(`${ORIGIN}/api/v1/auth/sso/login?returnTo=/gerador-qr-code?modo=dinamico`),
      {
        ASSETS: mockAssets,
        ACCOUNT_URL: 'https://account.satortenet.com',
        ACCOUNT_SERVICE: { fetch: async () => new Response('{}') },
        __store: new InMemoryLinksStore(),
      },
    );
    expect(res.status).toBe(302);
    const location = new URL(res.headers.get('Location') ?? '');
    expect(location.origin).toBe('https://account.satortenet.com');
    expect(location.searchParams.get('client_id')).toBe('likify');
    expect(location.searchParams.get('redirect_uri')).toBe(`${ORIGIN}/api/v1/auth/sso/callback`);
    expect(location.searchParams.get('code_challenge')).toBeTruthy();

    const setCookie = res.headers.get('Set-Cookie') ?? '';
    expect(setCookie).toContain(`${OIDC_COOKIE_NAME}=`);
    expect(setCookie).toContain('HttpOnly');
    expect(setCookie).toContain('Secure');
    expect(setCookie).toContain('SameSite=Lax');
    expect(setCookie).not.toContain('Domain=');
  });

  it('rejects callback with state mismatch', async () => {
    const oidcCookie = encodeURIComponent(
      JSON.stringify({ state: 'expected-state', verifier: 'v'.repeat(40), returnTo: '/painel' }),
    );
    const res = await worker.fetch(
      new Request(`${ORIGIN}/api/v1/auth/sso/callback?code=abc&state=wrong-state`, {
        headers: { Cookie: `${OIDC_COOKIE_NAME}=${oidcCookie}` },
      }),
      {
        ASSETS: mockAssets,
        ACCOUNT_SERVICE: { fetch: async () => new Response('{}') },
        __store: new InMemoryLinksStore(),
      },
    );
    expect(res.status).toBe(302);
    expect(res.headers.get('Location')).toBe('/entrar?auth=state_mismatch');
  });

  it('exchanges PKCE code and sets host-only session cookie without Domain', async () => {
    const verifier = 'v'.repeat(43);
    const state = 's'.repeat(24);
    const oidcCookie = encodeURIComponent(JSON.stringify({ state, verifier, returnTo: '/painel' }));

    let receivedChallengeMatch = false;
    const res = await worker.fetch(
      new Request(`${ORIGIN}/api/v1/auth/sso/callback?code=authcode&state=${state}`, {
        headers: { Cookie: `${OIDC_COOKIE_NAME}=${oidcCookie}` },
      }),
      {
        ASSETS: mockAssets,
        ACCOUNT_SERVICE: {
          fetch: async (url, init) => {
            expect(String(url)).toBe('https://account.internal/api/v1/internal/sessions/exchange');
            const body = JSON.parse(String(init?.body)) as {
              codeVerifier: string;
              clientId: string;
            };
            expect(body.clientId).toBe('likify');
            receivedChallengeMatch = (await sha256Base64Url(body.codeVerifier)).length > 20;
            return new Response(JSON.stringify({ sessionToken: VALID_TOKEN, expiresIn: 3600 }), {
              status: 200,
            });
          },
        },
        __store: new InMemoryLinksStore(),
      },
    );
    expect(receivedChallengeMatch).toBe(true);
    expect(res.status).toBe(302);
    expect(res.headers.get('Location')).toBe('/painel');
    const cookies = res.headers.getSetCookie?.() ?? [res.headers.get('Set-Cookie') ?? ''];
    const sessionHeader = cookies.find((c) => c.startsWith(`${SESSION_COOKIE_NAME}=`)) ?? '';
    expect(sessionHeader).toContain('HttpOnly');
    expect(sessionHeader).toContain('Secure');
    expect(sessionHeader).not.toContain('Domain=');
  });

  it('allows authenticated free user even when hasActiveEntitlement is false', async () => {
    const res = await worker.fetch(
      new Request(`${ORIGIN}/api/v1/auth/me`, {
        headers: { Cookie: `${SESSION_COOKIE_NAME}=${VALID_TOKEN}` },
      }),
      {
        ASSETS: mockAssets,
        ACCOUNT_SERVICE: {
          fetch: async () =>
            new Response(
              JSON.stringify({
                authenticated: true,
                hasActiveEntitlement: false,
                user: {
                  id: USER_A,
                  email: 'marina@exemplo.com.br',
                  emailVerified: true,
                  displayName: 'Marina',
                },
              }),
              { status: 200 },
            ),
        },
        __store: new InMemoryLinksStore(),
      },
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { authenticated: boolean; user: { id: string } };
    expect(body.authenticated).toBe(true);
    expect(body.user.id).toBe(USER_A);
  });

  it('blocks logout without matching Origin (CSRF)', async () => {
    const res = await worker.fetch(
      new Request(`${ORIGIN}/api/v1/auth/logout`, {
        method: 'POST',
        headers: {
          Origin: 'https://evil.example',
          Cookie: `${SESSION_COOKIE_NAME}=${VALID_TOKEN}`,
        },
      }),
      { ASSETS: mockAssets, __store: new InMemoryLinksStore() },
    );
    expect(res.status).toBe(403);
  });
});
