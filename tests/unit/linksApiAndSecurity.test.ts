import { describe, expect, it } from 'vitest';
import worker from '../../worker/index';
import { SESSION_COOKIE_NAME } from '../../worker/auth';
import { InMemoryLinksStore } from '../helpers/inMemoryLinksStore';

const ORIGIN = 'https://likify.satortenet.com';
const USER_A = '11111111-1111-4111-8111-111111111111';
const USER_B = '22222222-2222-4222-8222-222222222222';
const TOKEN_A = 'a'.repeat(40);
const TOKEN_B = 'b'.repeat(40);

function makeEnv(store: InMemoryLinksStore) {
  return {
    ASSETS: { fetch: async () => new Response('ok', { status: 200 }) },
    __store: store,
    ACCOUNT_SERVICE: {
      fetch: async (_url: string | URL | Request, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body)) as { token?: string };
        if (body.token === TOKEN_A) {
          return new Response(
            JSON.stringify({
              authenticated: true,
              hasActiveEntitlement: false,
              user: { id: USER_A, email: 'a@exemplo.com', emailVerified: true, displayName: 'A' },
            }),
          );
        }
        if (body.token === TOKEN_B) {
          return new Response(
            JSON.stringify({
              authenticated: true,
              hasActiveEntitlement: false,
              user: { id: USER_B, email: 'b@exemplo.com', emailVerified: true, displayName: 'B' },
            }),
          );
        }
        return new Response(JSON.stringify({ authenticated: false, user: null }));
      },
    },
  };
}

function authReq(
  path: string,
  method: string,
  token: string | null,
  body?: unknown,
  extraHeaders: Record<string, string> = {},
): Request {
  const headers: Record<string, string> = { ...extraHeaders };
  if (token) headers.Cookie = `${SESSION_COOKIE_NAME}=${token}`;
  if (method !== 'GET' && !headers.Origin) headers.Origin = ORIGIN;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  return new Request(`${ORIGIN}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : null,
  });
}

describe('Likify Links API — Authorization, CSRF, Quotas, CAS & Idempotency', () => {
  it('rejects unauthenticated access with 401 on all management endpoints', async () => {
    const env = makeEnv(new InMemoryLinksStore());
    expect((await worker.fetch(authReq('/api/v1/links', 'GET', null), env)).status).toBe(401);
    expect(
      (
        await worker.fetch(
          authReq('/api/v1/links', 'POST', null, {
            name: 'X',
            destination: { type: 'url', url: 'https://example.com' },
          }),
          env,
        )
      ).status,
    ).toBe(401);
  });

  it('blocks CSRF cross-origin mutations with 403', async () => {
    const env = makeEnv(new InMemoryLinksStore());
    const res = await worker.fetch(
      authReq(
        '/api/v1/links',
        'POST',
        TOKEN_A,
        { name: 'Menu', destination: { type: 'url', url: 'https://example.com/a' } },
        { Origin: 'https://evil.example' },
      ),
      env,
    );
    expect(res.status).toBe(403);
  });

  it('enforces strict Conta A vs Conta B isolation across every operation', async () => {
    const store = new InMemoryLinksStore();
    const env = makeEnv(store);

    const createdRes = await worker.fetch(
      authReq('/api/v1/links', 'POST', TOKEN_A, {
        name: 'Cardápio A',
        destination: { type: 'url', url: 'https://example.com/a' },
      }),
      env,
    );
    expect(createdRes.status).toBe(201);
    const { link } = (await createdRes.json()) as {
      link: { id: string; publicId: string; version: number; currentRevisionId: string };
    };

    // Account B cannot read detail, update destination, pause, reactivate, restore, or delete A's link
    expect(
      (await worker.fetch(authReq(`/api/v1/links/${link.id}`, 'GET', TOKEN_B), env)).status,
    ).toBe(404);
    expect(
      (
        await worker.fetch(
          authReq(`/api/v1/links/${link.id}/destination`, 'PUT', TOKEN_B, {
            expectedVersion: link.version,
            destination: { type: 'url', url: 'https://evil.example' },
          }),
          env,
        )
      ).status,
    ).toBe(404);
    expect(
      (await worker.fetch(authReq(`/api/v1/links/${link.id}/pause`, 'POST', TOKEN_B), env)).status,
    ).toBe(404);
    expect(
      (await worker.fetch(authReq(`/api/v1/links/${link.id}/reactivate`, 'POST', TOKEN_B), env))
        .status,
    ).toBe(404);
    expect(
      (
        await worker.fetch(
          authReq(`/api/v1/links/${link.id}/restore`, 'POST', TOKEN_B, {
            revisionId: link.currentRevisionId,
            expectedVersion: link.version,
          }),
          env,
        )
      ).status,
    ).toBe(404);
    expect(
      (await worker.fetch(authReq(`/api/v1/links/${link.id}`, 'DELETE', TOKEN_B), env)).status,
    ).toBe(404);
  });

  it('enforces quota 3/3 (paused counts; delete frees quota without recycling public_id)', async () => {
    const store = new InMemoryLinksStore();
    const env = makeEnv(store);

    const createdIds: string[] = [];
    const createdPublicIds: string[] = [];
    for (let i = 1; i <= 3; i += 1) {
      const res = await worker.fetch(
        authReq('/api/v1/links', 'POST', TOKEN_A, {
          name: `QR ${i}`,
          destination: { type: 'url', url: `https://example.com/${i}` },
        }),
        env,
      );
      expect(res.status).toBe(201);
      const { link } = (await res.json()) as { link: { id: string; publicId: string } };
      createdIds.push(link.id);
      createdPublicIds.push(link.publicId);
    }

    // Pause one — it STILL counts toward quota
    await worker.fetch(authReq(`/api/v1/links/${createdIds[0]}/pause`, 'POST', TOKEN_A), env);
    const fourthRes = await worker.fetch(
      authReq('/api/v1/links', 'POST', TOKEN_A, {
        name: 'QR 4',
        destination: { type: 'url', url: 'https://example.com/4' },
      }),
      env,
    );
    expect(fourthRes.status).toBe(409);

    // Delete one — frees quota, keeps tombstone permanently
    const delRes = await worker.fetch(
      authReq(`/api/v1/links/${createdIds[0]}`, 'DELETE', TOKEN_A),
      env,
    );
    expect(delRes.status).toBe(200);
    expect(store.publicIds.get(createdPublicIds[0] ?? '')?.status).toBe('tombstone');

    const replacementRes = await worker.fetch(
      authReq('/api/v1/links', 'POST', TOKEN_A, {
        name: 'QR Novo',
        destination: { type: 'url', url: 'https://example.com/novo' },
      }),
      env,
    );
    expect(replacementRes.status).toBe(201);
    const { link: replacement } = (await replacementRes.json()) as { link: { publicId: string } };
    expect(replacement.publicId).not.toBe(createdPublicIds[0]);
  });

  it('enforces CAS 409, idempotency keys, and preserves previous state on DB failure', async () => {
    const store = new InMemoryLinksStore();
    const env = makeEnv(store);

    const idemKey = 'create-key-123';
    const r1 = await worker.fetch(
      authReq(
        '/api/v1/links',
        'POST',
        TOKEN_A,
        { name: 'Idem', destination: { type: 'url', url: 'https://example.com/a' } },
        { 'Idempotency-Key': idemKey },
      ),
      env,
    );
    const r2 = await worker.fetch(
      authReq(
        '/api/v1/links',
        'POST',
        TOKEN_A,
        { name: 'Idem', destination: { type: 'url', url: 'https://example.com/a' } },
        { 'Idempotency-Key': idemKey },
      ),
      env,
    );
    const j1 = (await r1.json()) as { link: { id: string; version: number } };
    const j2 = (await r2.json()) as { link: { id: string } };
    expect(j1.link.id).toBe(j2.link.id);

    // Stale version -> 409
    const staleRes = await worker.fetch(
      authReq(`/api/v1/links/${j1.link.id}/destination`, 'PUT', TOKEN_A, {
        expectedVersion: 99,
        destination: { type: 'url', url: 'https://example.com/b' },
      }),
      env,
    );
    expect(staleRes.status).toBe(409);

    // DB failure -> 503 and previous destination preserved
    store.failNextDbOp = true;
    const failRes = await worker.fetch(
      authReq(`/api/v1/links/${j1.link.id}/destination`, 'PUT', TOKEN_A, {
        expectedVersion: j1.link.version,
        destination: { type: 'url', url: 'https://example.com/b' },
      }),
      env,
    );
    expect(failRes.status).toBe(503);

    const checkRes = await worker.fetch(
      authReq(`/api/v1/links/${j1.link.id}`, 'GET', TOKEN_A),
      env,
    );
    const detail = (await checkRes.json()) as { link: { destination: { url: string } } };
    expect(detail.link.destination.url).toBe('https://example.com/a');
  });

  it('prevents owner from reactivating a link suspended by moderation', async () => {
    const store = new InMemoryLinksStore();
    const env = makeEnv(store);

    const createdRes = await worker.fetch(
      authReq('/api/v1/links', 'POST', TOKEN_A, {
        name: 'Suspenso',
        destination: { type: 'url', url: 'https://example.com/ok' },
      }),
      env,
    );
    const { link } = (await createdRes.json()) as { link: { id: string } };
    store.suspendByModerator(link.id);

    const reactivateRes = await worker.fetch(
      authReq(`/api/v1/links/${link.id}/reactivate`, 'POST', TOKEN_A),
      env,
    );
    expect(reactivateRes.status).toBe(409);
  });
});
