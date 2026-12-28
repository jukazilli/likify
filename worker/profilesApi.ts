import { isUuid } from '../src/domain/links';
import { validateProfileData, type ProfileKind } from '../src/domain/profiles';
import { assertSameOrigin, verifySession, type AuthEnv } from './auth';
import type { R2BucketLike } from './mediaApi';
import type { ProfilesStore } from './profilesStore';
import type { StoreErrorCode } from './linksStore';

export interface ProfilesApiContext {
  readonly request: Request;
  readonly url: URL;
  readonly env: AuthEnv;
  readonly store: ProfilesStore;
  readonly mediaBucket?: R2BucketLike;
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
  const ct = request.headers.get('Content-Type') ?? '';
  if (!ct.includes('application/json')) return null;
  if (Number(request.headers.get('Content-Length') ?? '0') > 64_000) return null;
  try {
    const parsed: unknown = await request.json();
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

async function purgeR2Keys(
  bucket: R2BucketLike | undefined,
  keys: readonly string[],
): Promise<void> {
  if (!bucket || keys.length === 0) return;
  await Promise.all(keys.map((key) => bucket.delete(key).catch(() => {})));
}

export async function handleProfilesApi(ctx: ProfilesApiContext): Promise<Response | null> {
  const { request, url, env, store, mediaBucket, json } = ctx;
  const { pathname } = url;
  const method = request.method.toUpperCase();

  if (pathname !== '/api/v1/profiles' && !pathname.startsWith('/api/v1/profiles/')) {
    return null;
  }

  if (method !== 'GET' && method !== 'HEAD') {
    const csrfErr = assertSameOrigin(request, url, json);
    if (csrfErr) return csrfErr;
  }

  const user = await verifySession(request, env);
  if (!user) {
    return json({ error: 'Autenticação necessária para gerenciar perfis.' }, 401);
  }

  const origin = url.origin;

  // GET /api/v1/profiles
  if (pathname === '/api/v1/profiles' && method === 'GET') {
    const res = await store.listOwnerProfiles(user.id, origin);
    if (!res.ok) return json({ error: res.message }, statusFromStoreError(res.code));
    return json({ profiles: res.data });
  }

  // POST /api/v1/profiles
  if (pathname === '/api/v1/profiles' && method === 'POST') {
    const body = await readJsonBody(request);
    if (!body) return json({ error: 'Corpo JSON inválido.' }, 400);

    const kind: ProfileKind | null = body.kind === 'card' || body.kind === 'bio' ? body.kind : null;
    if (!kind) return json({ error: 'Tipo de perfil inválido (card ou bio).' }, 422);

    const dataCheck = validateProfileData(kind, body.data);
    if (!dataCheck.ok) {
      return json({ error: dataCheck.error, field: dataCheck.field }, 422);
    }

    const res = await store.createProfile({
      ownerUserId: user.id,
      kind,
      data: dataCheck.data,
      origin,
    });
    if (!res.ok) return json({ error: res.message }, statusFromStoreError(res.code));
    return json({ profile: res.data }, 201);
  }

  const rest = pathname.slice('/api/v1/profiles/'.length).split('/');
  const profileId = rest[0] ?? '';
  const action = rest[1] ?? '';

  if (!isUuid(profileId) || rest.length > 2) {
    return json({ error: 'Perfil não encontrado.' }, 404);
  }

  // GET /api/v1/profiles/:id
  if (rest.length === 1 && method === 'GET') {
    const res = await store.getOwnerProfileDetail(user.id, profileId, origin);
    if (!res.ok) return json({ error: res.message }, statusFromStoreError(res.code));
    return json(res.data);
  }

  // PUT /api/v1/profiles/:id
  if (rest.length === 1 && method === 'PUT') {
    const body = await readJsonBody(request);
    if (!body) return json({ error: 'Corpo JSON inválido.' }, 400);
    const expectedVersion = Number(body.expectedVersion);
    if (!Number.isInteger(expectedVersion) || expectedVersion < 1) {
      return json({ error: 'Versão esperada inválida.' }, 422);
    }
    const existing = await store.getOwnerProfileDetail(user.id, profileId, origin);
    if (!existing.ok) return json({ error: existing.message }, statusFromStoreError(existing.code));

    const dataCheck = validateProfileData(existing.data.profile.kind, body.data);
    if (!dataCheck.ok) {
      return json({ error: dataCheck.error, field: dataCheck.field }, 422);
    }

    const res = await store.updateProfile({
      ownerUserId: user.id,
      profileId,
      expectedVersion,
      data: dataCheck.data,
      origin,
    });
    if (!res.ok) return json({ error: res.message }, statusFromStoreError(res.code));
    await purgeR2Keys(mediaBucket, res.data.removedR2Keys);
    return json({ profile: res.data.profile });
  }

  // POST /api/v1/profiles/:id/pause
  if (action === 'pause' && method === 'POST') {
    const res = await store.changeProfileStatus(user.id, profileId, 'paused', origin);
    if (!res.ok) return json({ error: res.message }, statusFromStoreError(res.code));
    return json({ profile: res.data });
  }

  // POST /api/v1/profiles/:id/reactivate
  if (action === 'reactivate' && method === 'POST') {
    const res = await store.changeProfileStatus(user.id, profileId, 'active', origin);
    if (!res.ok) return json({ error: res.message }, statusFromStoreError(res.code));
    return json({ profile: res.data });
  }

  // DELETE /api/v1/profiles/:id
  if (rest.length === 1 && method === 'DELETE') {
    const res = await store.deleteProfile(user.id, profileId);
    if (!res.ok) return json({ error: res.message }, statusFromStoreError(res.code));
    await purgeR2Keys(mediaBucket, res.data.removedR2Keys);
    return json({ ok: true, deleted: true });
  }

  return json({ error: 'Operação não encontrada.' }, 404);
}
