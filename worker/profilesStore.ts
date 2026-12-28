import { encodePublicIdFromBytes, LIKIFY_QUOTAS } from '../src/domain/links';
import type { MediaKind } from '../src/domain/media';
import {
  buildProfileCanonicalUrl,
  validateProfileData,
  type ModerationReason,
  type ProfileData,
  type ProfileDetailView,
  type ProfileKind,
  type ProfileRevisionView,
  type ProfileStatus,
  type ProfileView,
} from '../src/domain/profiles';
import { withResolverTransaction, withUserTransaction, type DbEnv } from './db';
import type { StoreResult } from './linksStore';

export interface MediaAssetRecord {
  readonly id: string;
  readonly ownerUserId: string;
  readonly r2Key: string;
  readonly kind: MediaKind;
  readonly mimeType: 'image/webp';
  readonly bytesSize: number;
  readonly width: number;
  readonly height: number;
  readonly sha256: string;
  readonly status: 'active' | 'deleted';
}

export interface CreateProfileInput {
  readonly ownerUserId: string;
  readonly kind: ProfileKind;
  readonly data: ProfileData;
  readonly origin: string;
}

export interface UpdateProfileInput {
  readonly ownerUserId: string;
  readonly profileId: string;
  readonly expectedVersion: number;
  readonly data: ProfileData;
  readonly origin: string;
}

export interface UpdateProfileResult {
  readonly profile: ProfileView;
  readonly removedR2Keys: readonly string[];
}

export interface ResolvedPublicProfile {
  readonly publicId: string;
  readonly kind: ProfileKind;
  readonly status: ProfileStatus | 'tombstone';
  readonly data: ProfileData | null;
}

export interface SubmitReportInput {
  readonly publicId: string;
  readonly reason: ModerationReason;
  readonly details: string;
  readonly reporterIpHash: string;
}

export interface ProfilesStore {
  listOwnerProfiles(ownerUserId: string, origin: string): Promise<StoreResult<ProfileView[]>>;
  getOwnerProfileDetail(
    ownerUserId: string,
    profileId: string,
    origin: string,
  ): Promise<StoreResult<ProfileDetailView>>;
  createProfile(input: CreateProfileInput): Promise<StoreResult<ProfileView>>;
  updateProfile(input: UpdateProfileInput): Promise<StoreResult<UpdateProfileResult>>;
  changeProfileStatus(
    ownerUserId: string,
    profileId: string,
    targetStatus: 'active' | 'paused',
    origin: string,
  ): Promise<StoreResult<ProfileView>>;
  deleteProfile(
    ownerUserId: string,
    profileId: string,
  ): Promise<StoreResult<{ readonly deleted: true; readonly removedR2Keys: readonly string[] }>>;
  resolvePublicProfile(
    kind: ProfileKind,
    publicId: string,
  ): Promise<StoreResult<ResolvedPublicProfile>>;
  resolveOwnedActiveProfile(
    ownerUserId: string,
    kind: ProfileKind,
    profileId: string,
  ): Promise<StoreResult<{ readonly publicId: string; readonly kind: ProfileKind }>>;
  createMediaAsset(input: Omit<MediaAssetRecord, 'status'>): Promise<StoreResult<MediaAssetRecord>>;
  getMediaAssetForServe(assetId: string): Promise<StoreResult<MediaAssetRecord>>;
  submitModerationReport(
    input: SubmitReportInput,
  ): Promise<StoreResult<{ readonly reportId: string } | { readonly rateLimited: true }>>;
}

const REPORT_RATE_LIMIT_MAX = 5;

function generatePublicId(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return encodePublicIdFromBytes(bytes);
}

function toIso(value: unknown): string {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'string') return value;
  return new Date(0).toISOString();
}

function parseProfileData(
  kind: ProfileKind,
  raw: Record<string, unknown> | null,
): ProfileData | null {
  if (!raw) return null;
  const check = validateProfileData(kind, raw);
  return check.ok ? check.data : null;
}

export class PgProfilesStore implements ProfilesStore {
  constructor(private readonly env: DbEnv) {}

  async listOwnerProfiles(
    ownerUserId: string,
    origin: string,
  ): Promise<StoreResult<ProfileView[]>> {
    try {
      const rows = await withUserTransaction(this.env, ownerUserId, async (client) => {
        const res = await client.query<{
          id: string;
          public_id: string;
          kind: ProfileKind;
          status: ProfileStatus;
          version: number;
          current_revision_id: string;
          data: Record<string, unknown>;
          created_at: Date;
          updated_at: Date;
        }>(
          `SELECT p.id, p.public_id, p.kind, p.status, p.version, p.current_revision_id,
                  r.data, p.created_at, p.updated_at
             FROM likify_profiles p
             JOIN likify_profile_revisions r ON r.id = p.current_revision_id
            WHERE p.owner_user_id = $1 AND p.status <> 'deleted'
            ORDER BY p.kind ASC`,
          [ownerUserId],
        );
        return res.rows;
      });

      const list: ProfileView[] = [];
      for (const row of rows) {
        const data = parseProfileData(row.kind, row.data);
        if (!data) continue;
        list.push({
          id: row.id,
          publicId: row.public_id,
          canonicalUrl: buildProfileCanonicalUrl(origin, row.kind, row.public_id),
          kind: row.kind,
          status: row.status,
          version: row.version,
          currentRevisionId: row.current_revision_id,
          data,
          createdAt: toIso(row.created_at),
          updatedAt: toIso(row.updated_at),
        });
      }
      return { ok: true, data: list };
    } catch {
      return { ok: false, code: 'db_unavailable', message: 'Banco de dados indisponível.' };
    }
  }

  async getOwnerProfileDetail(
    ownerUserId: string,
    profileId: string,
    origin: string,
  ): Promise<StoreResult<ProfileDetailView>> {
    try {
      return await withUserTransaction(this.env, ownerUserId, async (client) => {
        const pRes = await client.query<{
          id: string;
          public_id: string;
          kind: ProfileKind;
          status: ProfileStatus;
          version: number;
          current_revision_id: string;
          data: Record<string, unknown>;
          created_at: Date;
          updated_at: Date;
        }>(
          `SELECT p.id, p.public_id, p.kind, p.status, p.version, p.current_revision_id,
                  r.data, p.created_at, p.updated_at
             FROM likify_profiles p
             JOIN likify_profile_revisions r ON r.id = p.current_revision_id
            WHERE p.id = $1 AND p.owner_user_id = $2 AND p.status <> 'deleted'
            LIMIT 1`,
          [profileId, ownerUserId],
        );
        const row = pRes.rows[0];
        if (!row) {
          return { ok: false, code: 'not_found', message: 'Perfil não encontrado.' };
        }
        const data = parseProfileData(row.kind, row.data);
        if (!data) {
          return { ok: false, code: 'invalid_destination', message: 'Revisão de perfil inválida.' };
        }

        const revRes = await client.query<{
          id: string;
          profile_id: string;
          rev_number: number;
          data: Record<string, unknown>;
          created_at: Date;
        }>(
          `SELECT id, profile_id, rev_number, data, created_at
             FROM likify_profile_revisions
            WHERE profile_id = $1 AND owner_user_id = $2
            ORDER BY rev_number DESC
            LIMIT $3`,
          [profileId, ownerUserId, LIKIFY_QUOTAS.MAX_REVISIONS_DISPLAY],
        );

        const history: ProfileRevisionView[] = [];
        for (const rev of revRes.rows) {
          const parsed = parseProfileData(row.kind, rev.data);
          if (!parsed) continue;
          history.push({
            id: rev.id,
            profileId: rev.profile_id,
            revNumber: rev.rev_number,
            data: parsed,
            createdAt: toIso(rev.created_at),
          });
        }

        return {
          ok: true,
          data: {
            profile: {
              id: row.id,
              publicId: row.public_id,
              canonicalUrl: buildProfileCanonicalUrl(origin, row.kind, row.public_id),
              kind: row.kind,
              status: row.status,
              version: row.version,
              currentRevisionId: row.current_revision_id,
              data,
              createdAt: toIso(row.created_at),
              updatedAt: toIso(row.updated_at),
            },
            history,
          },
        };
      });
    } catch {
      return { ok: false, code: 'db_unavailable', message: 'Banco de dados indisponível.' };
    }
  }

  async createProfile(input: CreateProfileInput): Promise<StoreResult<ProfileView>> {
    try {
      return await withUserTransaction(this.env, input.ownerUserId, async (client) => {
        await client.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [
          `likify_profile:${input.ownerUserId}:${input.kind}`,
        ]);

        const existsRes = await client.query<{ total: number }>(
          `SELECT COUNT(*)::int AS total
             FROM likify_profiles
            WHERE owner_user_id = $1 AND kind = $2 AND status <> 'deleted'`,
          [input.ownerUserId, input.kind],
        );
        if ((existsRes.rows[0]?.total ?? 0) >= 1) {
          return {
            ok: false,
            code: 'quota_exceeded',
            message:
              input.kind === 'card'
                ? 'Limite beta: você já possui 1 cartão digital ativo ou pausado.'
                : 'Limite beta: você já possui 1 página de links ativa ou pausada.',
          };
        }

        // Verify ownership of referenced media assets
        for (const assetId of [input.data.photoAssetId, input.data.coverAssetId]) {
          if (!assetId) continue;
          const m = await client.query<{ id: string }>(
            `SELECT id FROM likify_media_assets
              WHERE id = $1 AND owner_user_id = $2 AND status = 'active'`,
            [assetId, input.ownerUserId],
          );
          if (m.rows.length === 0) {
            return {
              ok: false,
              code: 'invalid_destination',
              message: 'Uma das imagens selecionadas não existe ou não pertence à sua conta.',
            };
          }
        }

        const profileId = crypto.randomUUID();
        let publicId = '';
        for (let attempt = 0; attempt < 5; attempt += 1) {
          const candidate = generatePublicId();
          const ins = await client.query(
            `INSERT INTO likify_public_ids (public_id, entity_kind, entity_id, owner_user_id, status)
             VALUES ($1, $2, $3, $4, 'active')
             ON CONFLICT (public_id) DO NOTHING
             RETURNING public_id`,
            [candidate, input.kind, profileId, input.ownerUserId],
          );
          if (ins.rows.length === 1) {
            publicId = candidate;
            break;
          }
        }
        if (!publicId) {
          return { ok: false, code: 'db_unavailable', message: 'Falha ao reservar endereço.' };
        }

        await client.query(
          `INSERT INTO likify_profiles (id, public_id, owner_user_id, kind, status, version)
           VALUES ($1, $2, $3, $4, 'active', 1)`,
          [profileId, publicId, input.ownerUserId, input.kind],
        );

        const revRes = await client.query<{ id: string; created_at: Date }>(
          `INSERT INTO likify_profile_revisions (profile_id, owner_user_id, rev_number, data, actor_user_id)
           VALUES ($1, $2, 1, $3::jsonb, $2)
           RETURNING id, created_at`,
          [profileId, input.ownerUserId, JSON.stringify(input.data)],
        );
        const rev = revRes.rows[0];
        if (!rev) throw new Error('rev_insert_failed');

        await client.query(
          `UPDATE likify_profiles SET current_revision_id = $1 WHERE id = $2 AND owner_user_id = $3`,
          [rev.id, profileId, input.ownerUserId],
        );

        await client.query(
          `INSERT INTO likify_audit_events (owner_user_id, entity_id, actor_user_id, action, metadata)
           VALUES ($1, $2, $1, 'profile_created', $3::jsonb)`,
          [input.ownerUserId, profileId, JSON.stringify({ kind: input.kind })],
        );

        const now = toIso(rev.created_at);
        return {
          ok: true,
          data: {
            id: profileId,
            publicId,
            canonicalUrl: buildProfileCanonicalUrl(input.origin, input.kind, publicId),
            kind: input.kind,
            status: 'active',
            version: 1,
            currentRevisionId: rev.id,
            data: input.data,
            createdAt: now,
            updatedAt: now,
          },
        };
      });
    } catch {
      return { ok: false, code: 'db_unavailable', message: 'Banco de dados indisponível.' };
    }
  }

  async updateProfile(input: UpdateProfileInput): Promise<StoreResult<UpdateProfileResult>> {
    try {
      return await withUserTransaction(this.env, input.ownerUserId, async (client) => {
        const pRes = await client.query<{
          id: string;
          public_id: string;
          kind: ProfileKind;
          status: ProfileStatus;
          version: number;
          current_revision_id: string;
          data: Record<string, unknown>;
          created_at: Date;
        }>(
          `SELECT p.id, p.public_id, p.kind, p.status, p.version, p.current_revision_id,
                  r.data, p.created_at
             FROM likify_profiles p
             JOIN likify_profile_revisions r ON r.id = p.current_revision_id
            WHERE p.id = $1 AND p.owner_user_id = $2 AND p.status <> 'deleted'
            FOR UPDATE OF p`,
          [input.profileId, input.ownerUserId],
        );
        const cur = pRes.rows[0];
        if (!cur) {
          return { ok: false, code: 'not_found', message: 'Perfil não encontrado.' };
        }
        if (cur.status === 'suspended') {
          return {
            ok: false,
            code: 'invalid_transition',
            message: 'Este perfil está suspenso pela moderação e não pode ser editado.',
          };
        }
        if (cur.version !== input.expectedVersion) {
          return {
            ok: false,
            code: 'version_conflict',
            message: 'Este perfil foi alterado em outra sessão. Recarregue antes de salvar.',
          };
        }

        // Verify ownership of newly attached assets
        for (const assetId of [input.data.photoAssetId, input.data.coverAssetId]) {
          if (!assetId) continue;
          const m = await client.query<{ id: string }>(
            `SELECT id FROM likify_media_assets
              WHERE id = $1 AND owner_user_id = $2 AND status = 'active'`,
            [assetId, input.ownerUserId],
          );
          if (m.rows.length === 0) {
            return {
              ok: false,
              code: 'invalid_destination',
              message: 'Imagem não encontrada ou não pertence à sua conta.',
            };
          }
        }

        const nextRevRes = await client.query<{ next_rev: number }>(
          `SELECT COALESCE(MAX(rev_number), 0)::int + 1 AS next_rev
             FROM likify_profile_revisions
            WHERE profile_id = $1 AND owner_user_id = $2`,
          [input.profileId, input.ownerUserId],
        );
        const nextRev = nextRevRes.rows[0]?.next_rev ?? 1;

        const revRes = await client.query<{ id: string; created_at: Date }>(
          `INSERT INTO likify_profile_revisions (profile_id, owner_user_id, rev_number, data, actor_user_id)
           VALUES ($1, $2, $3, $4::jsonb, $2)
           RETURNING id, created_at`,
          [input.profileId, input.ownerUserId, nextRev, JSON.stringify(input.data)],
        );
        const rev = revRes.rows[0];
        if (!rev) throw new Error('rev_insert_failed');

        const nextVersion = cur.version + 1;
        await client.query(
          `UPDATE likify_profiles SET current_revision_id = $1, version = $2
            WHERE id = $3 AND owner_user_id = $4`,
          [rev.id, nextVersion, input.profileId, input.ownerUserId],
        );

        // Identify replaced assets to purge from R2
        const prevData = parseProfileData(cur.kind, cur.data);
        const removedAssetIds: string[] = [];
        if (prevData?.photoAssetId && prevData.photoAssetId !== input.data.photoAssetId) {
          removedAssetIds.push(prevData.photoAssetId);
        }
        if (prevData?.coverAssetId && prevData.coverAssetId !== input.data.coverAssetId) {
          removedAssetIds.push(prevData.coverAssetId);
        }
        const removedR2Keys: string[] = [];
        if (removedAssetIds.length > 0) {
          const delAssets = await client.query<{ r2_key: string }>(
            `UPDATE likify_media_assets
                SET status = 'deleted', deleted_at = now()
              WHERE id = ANY($1::uuid[]) AND owner_user_id = $2 AND status = 'active'
              RETURNING r2_key`,
            [removedAssetIds, input.ownerUserId],
          );
          for (const a of delAssets.rows) {
            removedR2Keys.push(a.r2_key);
          }
        }

        await client.query(
          `INSERT INTO likify_audit_events (owner_user_id, entity_id, actor_user_id, action, metadata)
           VALUES ($1, $2, $1, 'profile_updated', $3::jsonb)`,
          [input.ownerUserId, input.profileId, JSON.stringify({ revNumber: nextRev })],
        );

        return {
          ok: true,
          data: {
            profile: {
              id: cur.id,
              publicId: cur.public_id,
              canonicalUrl: buildProfileCanonicalUrl(input.origin, cur.kind, cur.public_id),
              kind: cur.kind,
              status: cur.status,
              version: nextVersion,
              currentRevisionId: rev.id,
              data: input.data,
              createdAt: toIso(cur.created_at),
              updatedAt: toIso(rev.created_at),
            },
            removedR2Keys,
          },
        };
      });
    } catch {
      return { ok: false, code: 'db_unavailable', message: 'Banco de dados indisponível.' };
    }
  }

  async changeProfileStatus(
    ownerUserId: string,
    profileId: string,
    targetStatus: 'active' | 'paused',
    origin: string,
  ): Promise<StoreResult<ProfileView>> {
    try {
      return await withUserTransaction(this.env, ownerUserId, async (client) => {
        const res = await client.query<{
          id: string;
          public_id: string;
          kind: ProfileKind;
          status: ProfileStatus;
          version: number;
          current_revision_id: string;
          data: Record<string, unknown>;
          created_at: Date;
        }>(
          `SELECT p.id, p.public_id, p.kind, p.status, p.version, p.current_revision_id,
                  r.data, p.created_at
             FROM likify_profiles p
             JOIN likify_profile_revisions r ON r.id = p.current_revision_id
            WHERE p.id = $1 AND p.owner_user_id = $2 AND p.status <> 'deleted'
            FOR UPDATE OF p`,
          [profileId, ownerUserId],
        );
        const cur = res.rows[0];
        if (!cur) return { ok: false, code: 'not_found', message: 'Perfil não encontrado.' };
        if (cur.status === 'suspended') {
          return {
            ok: false,
            code: 'invalid_transition',
            message: 'Este perfil está suspenso pela moderação e não pode ser reativado.',
          };
        }
        if (cur.status === targetStatus) {
          return {
            ok: false,
            code: 'invalid_transition',
            message: 'O perfil já está neste estado.',
          };
        }
        const nextVersion = cur.version + 1;
        const upd = await client.query<{ updated_at: Date }>(
          `UPDATE likify_profiles SET status = $1, version = $2 WHERE id = $3 AND owner_user_id = $4 RETURNING updated_at`,
          [targetStatus, nextVersion, profileId, ownerUserId],
        );
        await client.query(
          `INSERT INTO likify_audit_events (owner_user_id, entity_id, actor_user_id, action)
           VALUES ($1, $2, $1, $3)`,
          [
            ownerUserId,
            profileId,
            targetStatus === 'paused' ? 'profile_paused' : 'profile_reactivated',
          ],
        );
        const data = parseProfileData(cur.kind, cur.data);
        if (!data) {
          return { ok: false, code: 'invalid_destination', message: 'Revisão inválida.' };
        }
        return {
          ok: true,
          data: {
            id: cur.id,
            publicId: cur.public_id,
            canonicalUrl: buildProfileCanonicalUrl(origin, cur.kind, cur.public_id),
            kind: cur.kind,
            status: targetStatus,
            version: nextVersion,
            currentRevisionId: cur.current_revision_id,
            data,
            createdAt: toIso(cur.created_at),
            updatedAt: toIso(upd.rows[0]?.updated_at),
          },
        };
      });
    } catch {
      return { ok: false, code: 'db_unavailable', message: 'Banco de dados indisponível.' };
    }
  }

  async deleteProfile(
    ownerUserId: string,
    profileId: string,
  ): Promise<StoreResult<{ readonly deleted: true; readonly removedR2Keys: readonly string[] }>> {
    try {
      return await withUserTransaction(this.env, ownerUserId, async (client) => {
        const res = await client.query<{
          id: string;
          public_id: string;
          kind: ProfileKind;
          data: Record<string, unknown>;
        }>(
          `SELECT p.id, p.public_id, p.kind, r.data
             FROM likify_profiles p
             JOIN likify_profile_revisions r ON r.id = p.current_revision_id
            WHERE p.id = $1 AND p.owner_user_id = $2 AND p.status <> 'deleted'
            FOR UPDATE OF p`,
          [profileId, ownerUserId],
        );
        const cur = res.rows[0];
        if (!cur) return { ok: false, code: 'not_found', message: 'Perfil não encontrado.' };

        await client.query(
          `UPDATE likify_profiles SET status = 'deleted', deleted_at = now(), version = version + 1
            WHERE id = $1 AND owner_user_id = $2`,
          [profileId, ownerUserId],
        );
        await client.query(
          `UPDATE likify_public_ids SET status = 'tombstone', deleted_at = now()
            WHERE public_id = $1 AND owner_user_id = $2`,
          [cur.public_id, ownerUserId],
        );

        const prevData = parseProfileData(cur.kind, cur.data);
        const assetIds = [prevData?.photoAssetId, prevData?.coverAssetId].filter(
          (v): v is string => typeof v === 'string',
        );
        const removedR2Keys: string[] = [];
        if (assetIds.length > 0) {
          const delRes = await client.query<{ r2_key: string }>(
            `UPDATE likify_media_assets SET status = 'deleted', deleted_at = now()
              WHERE id = ANY($1::uuid[]) AND owner_user_id = $2 AND status = 'active'
              RETURNING r2_key`,
            [assetIds, ownerUserId],
          );
          for (const row of delRes.rows) removedR2Keys.push(row.r2_key);
        }

        await client.query(
          `INSERT INTO likify_audit_events (owner_user_id, entity_id, actor_user_id, action)
           VALUES ($1, $2, $1, 'profile_deleted')`,
          [ownerUserId, profileId],
        );
        return { ok: true, data: { deleted: true, removedR2Keys } };
      });
    } catch {
      return { ok: false, code: 'db_unavailable', message: 'Banco de dados indisponível.' };
    }
  }

  async resolvePublicProfile(
    kind: ProfileKind,
    publicId: string,
  ): Promise<StoreResult<ResolvedPublicProfile>> {
    try {
      return await withResolverTransaction(this.env, async (client) => {
        const regRes = await client.query<{
          entity_id: string;
          entity_kind: string;
          status: 'active' | 'tombstone';
        }>(
          `SELECT entity_id, entity_kind, status FROM likify_public_ids WHERE public_id = $1 LIMIT 1`,
          [publicId],
        );
        const reg = regRes.rows[0];
        if (!reg || reg.entity_kind !== kind) {
          return { ok: false, code: 'not_found', message: 'Perfil não encontrado.' };
        }
        if (reg.status === 'tombstone') {
          return { ok: true, data: { publicId, kind, status: 'tombstone', data: null } };
        }
        const pRes = await client.query<{
          status: ProfileStatus;
          data: Record<string, unknown> | null;
        }>(
          `SELECT p.status, r.data
             FROM likify_profiles p
             LEFT JOIN likify_profile_revisions r ON r.id = p.current_revision_id
            WHERE p.id = $1 LIMIT 1`,
          [reg.entity_id],
        );
        const p = pRes.rows[0];
        if (!p || p.status === 'deleted') {
          return { ok: true, data: { publicId, kind, status: 'tombstone', data: null } };
        }
        if (p.status !== 'active') {
          return { ok: true, data: { publicId, kind, status: p.status, data: null } };
        }
        return {
          ok: true,
          data: { publicId, kind, status: 'active', data: parseProfileData(kind, p.data) },
        };
      });
    } catch {
      return { ok: false, code: 'db_unavailable', message: 'Serviço indisponível.' };
    }
  }

  async resolveOwnedActiveProfile(
    ownerUserId: string,
    kind: ProfileKind,
    profileId: string,
  ): Promise<StoreResult<{ readonly publicId: string; readonly kind: ProfileKind }>> {
    try {
      return await withResolverTransaction(this.env, async (client) => {
        const res = await client.query<{ public_id: string; kind: ProfileKind }>(
          `SELECT public_id, kind FROM likify_profiles
            WHERE id = $1 AND owner_user_id = $2 AND kind = $3 AND status = 'active'
            LIMIT 1`,
          [profileId, ownerUserId, kind],
        );
        const row = res.rows[0];
        if (!row) return { ok: false, code: 'not_found', message: 'Perfil indisponível.' };
        return { ok: true, data: { publicId: row.public_id, kind: row.kind } };
      });
    } catch {
      return { ok: false, code: 'db_unavailable', message: 'Serviço indisponível.' };
    }
  }

  async createMediaAsset(
    input: Omit<MediaAssetRecord, 'status'>,
  ): Promise<StoreResult<MediaAssetRecord>> {
    try {
      return await withUserTransaction(this.env, input.ownerUserId, async (client) => {
        await client.query(
          `INSERT INTO likify_media_assets (id, owner_user_id, r2_key, kind, mime_type, bytes_size, width, height, sha256, status)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'active')`,
          [
            input.id,
            input.ownerUserId,
            input.r2Key,
            input.kind,
            input.mimeType,
            input.bytesSize,
            input.width,
            input.height,
            input.sha256,
          ],
        );
        await client.query(
          `INSERT INTO likify_audit_events (owner_user_id, entity_id, actor_user_id, action, metadata)
           VALUES ($1, $2, $1, 'media_uploaded', $3::jsonb)`,
          [
            input.ownerUserId,
            input.id,
            JSON.stringify({ kind: input.kind, bytes: input.bytesSize }),
          ],
        );
        return { ok: true, data: { ...input, status: 'active' } };
      });
    } catch {
      return { ok: false, code: 'db_unavailable', message: 'Banco de dados indisponível.' };
    }
  }

  async getMediaAssetForServe(assetId: string): Promise<StoreResult<MediaAssetRecord>> {
    try {
      return await withResolverTransaction(this.env, async (client) => {
        const res = await client.query<{
          id: string;
          owner_user_id: string;
          r2_key: string;
          kind: MediaKind;
          mime_type: 'image/webp';
          bytes_size: number;
          width: number;
          height: number;
          sha256: string;
          status: 'active' | 'deleted';
        }>(
          `SELECT id, owner_user_id, r2_key, kind, mime_type, bytes_size, width, height, sha256, status
             FROM likify_media_assets WHERE id = $1 LIMIT 1`,
          [assetId],
        );
        const row = res.rows[0];
        if (!row) return { ok: false, code: 'not_found', message: 'Imagem não encontrada.' };
        return {
          ok: true,
          data: {
            id: row.id,
            ownerUserId: row.owner_user_id,
            r2Key: row.r2_key,
            kind: row.kind,
            mimeType: row.mime_type,
            bytesSize: row.bytes_size,
            width: row.width,
            height: row.height,
            sha256: row.sha256,
            status: row.status,
          },
        };
      });
    } catch {
      return { ok: false, code: 'db_unavailable', message: 'Serviço indisponível.' };
    }
  }

  async submitModerationReport(
    input: SubmitReportInput,
  ): Promise<StoreResult<{ readonly reportId: string } | { readonly rateLimited: true }>> {
    try {
      return await withResolverTransaction(this.env, async (client) => {
        const countRes = await client.query<{ total: number }>(
          `SELECT COUNT(*)::int AS total
             FROM likify_moderation_reports
            WHERE reporter_ip_hash = $1 AND created_at > now() - interval '15 minutes'`,
          [input.reporterIpHash],
        );
        if ((countRes.rows[0]?.total ?? 0) >= REPORT_RATE_LIMIT_MAX) {
          return { ok: true, data: { rateLimited: true } };
        }
        const ins = await client.query<{ id: string }>(
          `INSERT INTO likify_moderation_reports (public_id, reason, details, reporter_ip_hash)
           VALUES ($1, $2, $3, $4)
           RETURNING id`,
          [input.publicId, input.reason, input.details, input.reporterIpHash],
        );
        return { ok: true, data: { reportId: ins.rows[0]?.id ?? '' } };
      });
    } catch {
      return { ok: false, code: 'db_unavailable', message: 'Serviço indisponível.' };
    }
  }
}
