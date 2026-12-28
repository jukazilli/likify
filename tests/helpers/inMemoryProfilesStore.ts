import crypto from 'node:crypto';
import { encodePublicIdFromBytes, LIKIFY_QUOTAS } from '../../src/domain/links';
import {
  buildProfileCanonicalUrl,
  type ProfileData,
  type ProfileDetailView,
  type ProfileKind,
  type ProfileStatus,
  type ProfileView,
} from '../../src/domain/profiles';
import type { StoreResult } from '../../worker/linksStore';
import type { R2BucketLike, R2ObjectLike } from '../../worker/mediaApi';
import type {
  CreateProfileInput,
  MediaAssetRecord,
  ProfilesStore,
  ResolvedPublicProfile,
  SubmitReportInput,
  UpdateProfileInput,
  UpdateProfileResult,
} from '../../worker/profilesStore';

interface StoredProfile {
  id: string;
  publicId: string;
  ownerUserId: string;
  kind: ProfileKind;
  status: ProfileStatus;
  version: number;
  currentRevisionId: string;
  revisions: { id: string; revNumber: number; data: ProfileData; createdAt: string }[];
  createdAt: string;
  updatedAt: string;
}

export class InMemoryR2Bucket implements R2BucketLike {
  public readonly objects = new Map<string, Uint8Array>();

  async put(key: string, value: Uint8Array | ArrayBuffer | ReadableStream): Promise<void> {
    if (value instanceof Uint8Array) {
      this.objects.set(key, value.slice());
    } else if (value instanceof ArrayBuffer) {
      this.objects.set(key, new Uint8Array(value.slice(0)));
    } else {
      throw new Error('Unsupported test stream');
    }
  }

  async get(key: string): Promise<R2ObjectLike | null> {
    const data = this.objects.get(key);
    if (!data) return null;
    const copy = data.slice();
    return {
      body: copy,
      async arrayBuffer() {
        return copy.buffer.slice(copy.byteOffset, copy.byteOffset + copy.byteLength);
      },
    };
  }

  async delete(key: string): Promise<void> {
    this.objects.delete(key);
  }
}

export class InMemoryProfilesStore implements ProfilesStore {
  public readonly profiles = new Map<string, StoredProfile>();
  public readonly publicIds = new Map<
    string,
    { entityId: string; kind: ProfileKind; ownerUserId: string; status: 'active' | 'tombstone' }
  >();
  public readonly media = new Map<string, MediaAssetRecord>();
  public readonly reports: { ipHash: string; publicId: string; reason: string }[] = [];

  private toView(p: StoredProfile, origin: string): ProfileView {
    const current = p.revisions.find((r) => r.id === p.currentRevisionId) ?? p.revisions[0];
    if (!current) throw new Error('missing_revision');
    return {
      id: p.id,
      publicId: p.publicId,
      canonicalUrl: buildProfileCanonicalUrl(origin, p.kind, p.publicId),
      kind: p.kind,
      status: p.status,
      version: p.version,
      currentRevisionId: p.currentRevisionId,
      data: current.data,
      createdAt: p.createdAt,
      updatedAt: p.updatedAt,
    };
  }

  async listOwnerProfiles(
    ownerUserId: string,
    origin: string,
  ): Promise<StoreResult<ProfileView[]>> {
    const out: ProfileView[] = [];
    for (const p of this.profiles.values()) {
      if (p.ownerUserId === ownerUserId && p.status !== 'deleted') {
        out.push(this.toView(p, origin));
      }
    }
    return { ok: true, data: out };
  }

  async getOwnerProfileDetail(
    ownerUserId: string,
    profileId: string,
    origin: string,
  ): Promise<StoreResult<ProfileDetailView>> {
    const p = this.profiles.get(profileId);
    if (!p || p.ownerUserId !== ownerUserId || p.status === 'deleted') {
      return { ok: false, code: 'not_found', message: 'Perfil não encontrado.' };
    }
    return {
      ok: true,
      data: {
        profile: this.toView(p, origin),
        history: [...p.revisions]
          .sort((a, b) => b.revNumber - a.revNumber)
          .slice(0, LIKIFY_QUOTAS.MAX_REVISIONS_DISPLAY)
          .map((r) => ({
            id: r.id,
            profileId: p.id,
            revNumber: r.revNumber,
            data: r.data,
            createdAt: r.createdAt,
          })),
      },
    };
  }

  async createProfile(input: CreateProfileInput): Promise<StoreResult<ProfileView>> {
    for (const p of this.profiles.values()) {
      if (p.ownerUserId === input.ownerUserId && p.kind === input.kind && p.status !== 'deleted') {
        return { ok: false, code: 'quota_exceeded', message: 'Quota excedida.' };
      }
    }
    for (const assetId of [input.data.photoAssetId, input.data.coverAssetId]) {
      if (!assetId) continue;
      const asset = this.media.get(assetId);
      if (!asset || asset.ownerUserId !== input.ownerUserId || asset.status !== 'active') {
        return { ok: false, code: 'invalid_destination', message: 'Imagem inválida.' };
      }
    }
    const id = crypto.randomUUID();
    const publicId = encodePublicIdFromBytes(new Uint8Array(crypto.randomBytes(16)));
    const revId = crypto.randomUUID();
    const now = new Date().toISOString();
    const stored: StoredProfile = {
      id,
      publicId,
      ownerUserId: input.ownerUserId,
      kind: input.kind,
      status: 'active',
      version: 1,
      currentRevisionId: revId,
      revisions: [{ id: revId, revNumber: 1, data: input.data, createdAt: now }],
      createdAt: now,
      updatedAt: now,
    };
    this.profiles.set(id, stored);
    this.publicIds.set(publicId, {
      entityId: id,
      kind: input.kind,
      ownerUserId: input.ownerUserId,
      status: 'active',
    });
    return { ok: true, data: this.toView(stored, input.origin) };
  }

  async updateProfile(input: UpdateProfileInput): Promise<StoreResult<UpdateProfileResult>> {
    const p = this.profiles.get(input.profileId);
    if (!p || p.ownerUserId !== input.ownerUserId || p.status === 'deleted') {
      return { ok: false, code: 'not_found', message: 'Perfil não encontrado.' };
    }
    if (p.version !== input.expectedVersion) {
      return { ok: false, code: 'version_conflict', message: 'Conflito de versão.' };
    }
    const prev = p.revisions.find((r) => r.id === p.currentRevisionId)?.data;
    const removedR2Keys: string[] = [];
    for (const oldId of [prev?.photoAssetId, prev?.coverAssetId]) {
      if (!oldId) continue;
      if (oldId !== input.data.photoAssetId && oldId !== input.data.coverAssetId) {
        const asset = this.media.get(oldId);
        if (asset && asset.ownerUserId === input.ownerUserId && asset.status === 'active') {
          this.media.set(oldId, { ...asset, status: 'deleted' });
          removedR2Keys.push(asset.r2Key);
        }
      }
    }
    const revId = crypto.randomUUID();
    const now = new Date().toISOString();
    p.revisions.push({
      id: revId,
      revNumber: p.revisions.length + 1,
      data: input.data,
      createdAt: now,
    });
    p.currentRevisionId = revId;
    p.version += 1;
    p.updatedAt = now;
    return { ok: true, data: { profile: this.toView(p, input.origin), removedR2Keys } };
  }

  async changeProfileStatus(
    ownerUserId: string,
    profileId: string,
    targetStatus: 'active' | 'paused',
    origin: string,
  ): Promise<StoreResult<ProfileView>> {
    const p = this.profiles.get(profileId);
    if (!p || p.ownerUserId !== ownerUserId || p.status === 'deleted') {
      return { ok: false, code: 'not_found', message: 'Perfil não encontrado.' };
    }
    if (p.status === 'suspended' || p.status === targetStatus) {
      return { ok: false, code: 'invalid_transition', message: 'Transição inválida.' };
    }
    p.status = targetStatus;
    p.version += 1;
    p.updatedAt = new Date().toISOString();
    return { ok: true, data: this.toView(p, origin) };
  }

  async deleteProfile(
    ownerUserId: string,
    profileId: string,
  ): Promise<StoreResult<{ readonly deleted: true; readonly removedR2Keys: readonly string[] }>> {
    const p = this.profiles.get(profileId);
    if (!p || p.ownerUserId !== ownerUserId || p.status === 'deleted') {
      return { ok: false, code: 'not_found', message: 'Perfil não encontrado.' };
    }
    const cur = p.revisions.find((r) => r.id === p.currentRevisionId)?.data;
    const removedR2Keys: string[] = [];
    for (const id of [cur?.photoAssetId, cur?.coverAssetId]) {
      if (!id) continue;
      const asset = this.media.get(id);
      if (asset && asset.ownerUserId === ownerUserId && asset.status === 'active') {
        this.media.set(id, { ...asset, status: 'deleted' });
        removedR2Keys.push(asset.r2Key);
      }
    }
    p.status = 'deleted';
    p.version += 1;
    const reg = this.publicIds.get(p.publicId);
    if (reg) reg.status = 'tombstone';
    return { ok: true, data: { deleted: true, removedR2Keys } };
  }

  async resolvePublicProfile(
    kind: ProfileKind,
    publicId: string,
  ): Promise<StoreResult<ResolvedPublicProfile>> {
    const reg = this.publicIds.get(publicId);
    if (!reg || reg.kind !== kind) {
      return { ok: false, code: 'not_found', message: 'Perfil não encontrado.' };
    }
    if (reg.status === 'tombstone') {
      return { ok: true, data: { publicId, kind, status: 'tombstone', data: null } };
    }
    const p = this.profiles.get(reg.entityId);
    if (!p || p.status === 'deleted') {
      return { ok: true, data: { publicId, kind, status: 'tombstone', data: null } };
    }
    if (p.status !== 'active') {
      return { ok: true, data: { publicId, kind, status: p.status, data: null } };
    }
    const cur = p.revisions.find((r) => r.id === p.currentRevisionId)?.data ?? null;
    return { ok: true, data: { publicId, kind, status: 'active', data: cur } };
  }

  async resolveOwnedActiveProfile(
    ownerUserId: string,
    kind: ProfileKind,
    profileId: string,
  ): Promise<StoreResult<{ readonly publicId: string; readonly kind: ProfileKind }>> {
    const p = this.profiles.get(profileId);
    if (!p || p.ownerUserId !== ownerUserId || p.kind !== kind || p.status !== 'active') {
      return { ok: false, code: 'not_found', message: 'Perfil indisponível.' };
    }
    return { ok: true, data: { publicId: p.publicId, kind: p.kind } };
  }

  async createMediaAsset(
    input: Omit<MediaAssetRecord, 'status'>,
  ): Promise<StoreResult<MediaAssetRecord>> {
    const rec: MediaAssetRecord = { ...input, status: 'active' };
    this.media.set(rec.id, rec);
    return { ok: true, data: rec };
  }

  async getMediaAssetForServe(assetId: string): Promise<StoreResult<MediaAssetRecord>> {
    const rec = this.media.get(assetId);
    if (!rec) return { ok: false, code: 'not_found', message: 'Imagem não encontrada.' };
    return { ok: true, data: rec };
  }

  async submitModerationReport(
    input: SubmitReportInput,
  ): Promise<StoreResult<{ readonly reportId: string } | { readonly rateLimited: true }>> {
    const count = this.reports.filter((r) => r.ipHash === input.reporterIpHash).length;
    if (count >= 5) {
      return { ok: true, data: { rateLimited: true } };
    }
    this.reports.push({
      ipHash: input.reporterIpHash,
      publicId: input.publicId,
      reason: input.reason,
    });
    return { ok: true, data: { reportId: crypto.randomUUID() } };
  }
}
