import {
  isUuid,
  LIKIFY_QUOTAS,
  normalizeQrColor,
  validateDynamicDestination,
  validateLinkName,
} from '../src/domain/links';
import { assertSameOrigin, verifySession, type AuthEnv } from './auth';
import type { LinksStore, StoreErrorCode } from './linksStore';

export interface LinksApiContext {
  readonly request: Request;
  readonly url: URL;
  readonly env: AuthEnv;
  readonly store: LinksStore;
  readonly json: (
    payload: unknown,
    status?: number,
    extraHeaders?: Readonly<Record<string, string>>,
  ) => Response;
}

function statusFromStoreError(code: StoreErrorCode): number {
  switch (code) {
    case 'not_found':
      return 404;
    case 'quota_exceeded':
    case 'version_conflict':
    case 'invalid_transition':
      return 409;
    case 'invalid_destination':
      return 422;
    case 'db_unavailable':
      return 503;
  }
}

async function readJsonBody(request: Request): Promise<Record<string, unknown> | null> {
  const contentType = request.headers.get('Content-Type') ?? '';
  if (!contentType.includes('application/json')) {
    return null;
  }
  const contentLength = Number(request.headers.get('Content-Length') ?? '0');
  if (contentLength > 32_000) {
    return null;
  }
  try {
    const parsed: unknown = await request.json();
    if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return null;
  } catch {
    return null;
  }
}

function readIdempotencyKey(request: Request): string | null {
  const raw = request.headers.get('Idempotency-Key')?.trim() ?? '';
  if (!raw || raw.length > 128) return null;
  return raw;
}

export async function handleLinksApi(ctx: LinksApiContext): Promise<Response | null> {
  const { request, url, env, store, json } = ctx;
  const { pathname } = url;
  const method = request.method.toUpperCase();

  if (pathname !== '/api/v1/links' && !pathname.startsWith('/api/v1/links/')) {
    return null;
  }

  // Require CSRF protection on every mutating method
  if (method !== 'GET' && method !== 'HEAD') {
    const csrfErr = assertSameOrigin(request, url, json);
    if (csrfErr) return csrfErr;
  }

  // Require verified central session for every management operation
  const user = await verifySession(request, env);
  if (!user) {
    return json({ error: 'Autenticação necessária para gerenciar recursos.' }, 401);
  }

  const origin = url.origin;

  // GET /api/v1/links
  if (pathname === '/api/v1/links' && method === 'GET') {
    const res = await store.listOwnerLinks(user.id, origin);
    if (!res.ok) return json({ error: res.message }, statusFromStoreError(res.code));
    return json({
      links: res.data,
      quota: {
        used: res.data.length,
        max: LIKIFY_QUOTAS.MAX_DYNAMIC_LINKS,
      },
    });
  }

  // POST /api/v1/links
  if (pathname === '/api/v1/links' && method === 'POST') {
    const body = await readJsonBody(request);
    if (!body) {
      return json({ error: 'Corpo JSON inválido.' }, 400);
    }
    const nameCheck = validateLinkName(typeof body.name === 'string' ? body.name : '');
    if (!nameCheck.ok) {
      return json({ error: nameCheck.error, field: 'name' }, 422);
    }
    const destCheck = validateDynamicDestination(body.destination);
    if (!destCheck.ok) {
      return json({ error: destCheck.error, field: destCheck.field }, 422);
    }
    const qrColor = normalizeQrColor(body.qrColor);
    const idempotencyKey = readIdempotencyKey(request);

    const res = await store.createLink({
      ownerUserId: user.id,
      name: nameCheck.name,
      qrColor,
      destination: destCheck.destination,
      idempotencyKey,
      origin,
    });
    if (!res.ok) return json({ error: res.message }, statusFromStoreError(res.code));
    return json({ link: res.data }, 201);
  }

  // Sub-routes under /api/v1/links/:id
  const rest = pathname.slice('/api/v1/links/'.length).split('/');
  const linkId = rest[0] ?? '';
  const action = rest[1] ?? '';

  if (!isUuid(linkId) || rest.length > 2) {
    return json({ error: 'Recurso não encontrado.' }, 404);
  }

  // GET /api/v1/links/:id
  if (rest.length === 1 && method === 'GET') {
    const res = await store.getOwnerLinkDetail(user.id, linkId, origin);
    if (!res.ok) return json({ error: res.message }, statusFromStoreError(res.code));
    return json(res.data);
  }

  // DELETE /api/v1/links/:id
  if (rest.length === 1 && method === 'DELETE') {
    const res = await store.deleteLink(user.id, linkId);
    if (!res.ok) return json({ error: res.message }, statusFromStoreError(res.code));
    return json({ ok: true, deleted: true });
  }

  // PUT /api/v1/links/:id/destination
  if (action === 'destination' && method === 'PUT') {
    const body = await readJsonBody(request);
    if (!body) return json({ error: 'Corpo JSON inválido.' }, 400);

    const expectedVersion = Number(body.expectedVersion);
    if (!Number.isInteger(expectedVersion) || expectedVersion < 1) {
      return json({ error: 'Versão esperada inválida.' }, 422);
    }
    const destCheck = validateDynamicDestination(body.destination);
    if (!destCheck.ok) {
      return json({ error: destCheck.error, field: destCheck.field }, 422);
    }
    const res = await store.updateDestination({
      ownerUserId: user.id,
      linkId,
      expectedVersion,
      destination: destCheck.destination,
      idempotencyKey: readIdempotencyKey(request),
      origin,
    });
    if (!res.ok) return json({ error: res.message }, statusFromStoreError(res.code));
    return json({ link: res.data });
  }

  // POST /api/v1/links/:id/restore
  if (action === 'restore' && method === 'POST') {
    const body = await readJsonBody(request);
    if (!body) return json({ error: 'Corpo JSON inválido.' }, 400);

    const revisionId = typeof body.revisionId === 'string' ? body.revisionId.trim() : '';
    const expectedVersion = Number(body.expectedVersion);
    if (!isUuid(revisionId) || !Number.isInteger(expectedVersion) || expectedVersion < 1) {
      return json({ error: 'Revisão ou versão inválida.' }, 422);
    }
    const res = await store.restoreRevision({
      ownerUserId: user.id,
      linkId,
      revisionId,
      expectedVersion,
      origin,
    });
    if (!res.ok) return json({ error: res.message }, statusFromStoreError(res.code));
    return json({ link: res.data });
  }

  // POST /api/v1/links/:id/pause
  if (action === 'pause' && method === 'POST') {
    const res = await store.changeStatus({
      ownerUserId: user.id,
      linkId,
      targetStatus: 'paused',
      origin,
    });
    if (!res.ok) return json({ error: res.message }, statusFromStoreError(res.code));
    return json({ link: res.data });
  }

  // POST /api/v1/links/:id/reactivate
  if (action === 'reactivate' && method === 'POST') {
    const res = await store.changeStatus({
      ownerUserId: user.id,
      linkId,
      targetStatus: 'active',
      origin,
    });
    if (!res.ok) return json({ error: res.message }, statusFromStoreError(res.code));
    return json({ link: res.data });
  }

  return json({ error: 'Operação não encontrada.' }, 404);
}
