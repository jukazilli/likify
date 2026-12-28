import crypto from 'node:crypto';
import {
  buildCanonicalShortUrl,
  canTransitionLinkStatus,
  encodePublicIdFromBytes,
  LIKIFY_QUOTAS,
  validateDynamicDestination,
  type DynamicDestination,
  type DynamicLinkDetailView,
  type DynamicLinkStatus,
  type DynamicLinkView,
  type LinkRevisionView,
} from '../../src/domain/links';
import type { QrColorHex } from '../../src/domain/qr';
import type {
  CreateLinkInput,
  LinksStore,
  ResolvedPublicLink,
  RestoreRevisionInput,
  StatusChangeInput,
  StoreResult,
  UpdateDestinationInput,
} from '../../worker/linksStore';

interface StoredLink {
  id: string;
  publicId: string;
  ownerUserId: string;
  name: string;
  status: DynamicLinkStatus;
  version: number;
  qrColor: QrColorHex;
  currentRevisionId: string;
  idempotencyKey: string | null;
  createdAt: string;
  updatedAt: string;
}

interface StoredRevision {
  id: string;
  linkId: string;
  ownerUserId: string;
  revNumber: number;
  destination: DynamicDestination;
  idempotencyKey: string | null;
  createdAt: string;
}

interface StoredPublicId {
  publicId: string;
  entityId: string;
  ownerUserId: string;
  status: 'active' | 'tombstone';
}

/**
 * Test-only in-memory implementation of LinksStore enforcing the exact same
 * invariants as PgLinksStore (owner isolation, quota 3, CAS 409, idempotency,
 * immutable revisions, and irreversible tombstones).
 */
export class InMemoryLinksStore implements LinksStore {
  public readonly publicIds = new Map<string, StoredPublicId>();
  public readonly links = new Map<string, StoredLink>();
  public readonly revisions = new Map<string, StoredRevision[]>();
  public readonly dailyMetrics = new Map<string, number>();

  public failNextDbOp = false;
  public failMetrics = false;

  private shouldFail(): boolean {
    if (this.failNextDbOp) {
      this.failNextDbOp = false;
      return true;
    }
    return false;
  }

  private getCurrentRevision(link: StoredLink): StoredRevision | null {
    const list = this.revisions.get(link.id) ?? [];
    return list.find((r) => r.id === link.currentRevisionId) ?? null;
  }

  private sumHits(entityId: string): number {
    let sum = 0;
    for (const [key, val] of this.dailyMetrics.entries()) {
      if (key.startsWith(`${entityId}:`)) sum += val;
    }
    return sum;
  }

  private toView(link: StoredLink, origin: string): DynamicLinkView | null {
    const rev = this.getCurrentRevision(link);
    if (!rev) return null;
    return {
      id: link.id,
      publicId: link.publicId,
      canonicalUrl: buildCanonicalShortUrl(origin, link.publicId),
      name: link.name,
      status: link.status,
      version: link.version,
      qrColor: link.qrColor,
      currentRevisionId: link.currentRevisionId,
      destination: rev.destination,
      totalHits: this.sumHits(link.id),
      createdAt: link.createdAt,
      updatedAt: link.updatedAt,
    };
  }

  public suspendByModerator(linkId: string): void {
    const link = this.links.get(linkId);
    if (link && link.status !== 'deleted') {
      link.status = 'suspended';
      link.version += 1;
    }
  }

  async listOwnerLinks(
    ownerUserId: string,
    origin: string,
  ): Promise<StoreResult<DynamicLinkView[]>> {
    if (this.shouldFail()) {
      return { ok: false, code: 'db_unavailable', message: 'Banco indisponível.' };
    }
    const items: DynamicLinkView[] = [];
    for (const link of this.links.values()) {
      if (link.ownerUserId === ownerUserId && link.status !== 'deleted') {
        const view = this.toView(link, origin);
        if (view) items.push(view);
      }
    }
    return { ok: true, data: items };
  }

  async getOwnerLinkDetail(
    ownerUserId: string,
    linkId: string,
    origin: string,
  ): Promise<StoreResult<DynamicLinkDetailView>> {
    if (this.shouldFail()) {
      return { ok: false, code: 'db_unavailable', message: 'Banco indisponível.' };
    }
    const link = this.links.get(linkId);
    if (!link || link.ownerUserId !== ownerUserId || link.status === 'deleted') {
      return { ok: false, code: 'not_found', message: 'Recurso não encontrado.' };
    }
    const view = this.toView(link, origin);
    if (!view) {
      return { ok: false, code: 'invalid_destination', message: 'Destino inválido.' };
    }
    const history: LinkRevisionView[] = [...(this.revisions.get(link.id) ?? [])]
      .sort((a, b) => b.revNumber - a.revNumber)
      .slice(0, LIKIFY_QUOTAS.MAX_REVISIONS_DISPLAY)
      .map((r) => ({
        id: r.id,
        linkId: r.linkId,
        revNumber: r.revNumber,
        destination: r.destination,
        createdAt: r.createdAt,
      }));
    return { ok: true, data: { link: view, history } };
  }

  async createLink(input: CreateLinkInput): Promise<StoreResult<DynamicLinkView>> {
    if (this.shouldFail()) {
      return { ok: false, code: 'db_unavailable', message: 'Banco indisponível.' };
    }
    if (input.idempotencyKey) {
      for (const link of this.links.values()) {
        if (
          link.ownerUserId === input.ownerUserId &&
          link.idempotencyKey === input.idempotencyKey
        ) {
          const view = this.toView(link, input.origin);
          if (view) return { ok: true, data: view };
        }
      }
    }
    let used = 0;
    for (const link of this.links.values()) {
      if (link.ownerUserId === input.ownerUserId && link.status !== 'deleted') {
        used += 1;
      }
    }
    if (used >= LIKIFY_QUOTAS.MAX_DYNAMIC_LINKS) {
      return {
        ok: false,
        code: 'quota_exceeded',
        message: `Limite beta atingido: até ${LIKIFY_QUOTAS.MAX_DYNAMIC_LINKS} QR Codes dinâmicos por conta.`,
      };
    }

    const linkId = crypto.randomUUID();
    const publicId = encodePublicIdFromBytes(new Uint8Array(crypto.randomBytes(16)));
    const revId = crypto.randomUUID();
    const now = new Date().toISOString();

    this.publicIds.set(publicId, {
      publicId,
      entityId: linkId,
      ownerUserId: input.ownerUserId,
      status: 'active',
    });
    const storedLink: StoredLink = {
      id: linkId,
      publicId,
      ownerUserId: input.ownerUserId,
      name: input.name,
      status: 'active',
      version: 1,
      qrColor: input.qrColor,
      currentRevisionId: revId,
      idempotencyKey: input.idempotencyKey,
      createdAt: now,
      updatedAt: now,
    };
    this.links.set(linkId, storedLink);
    this.revisions.set(linkId, [
      {
        id: revId,
        linkId,
        ownerUserId: input.ownerUserId,
        revNumber: 1,
        destination: input.destination,
        idempotencyKey: input.idempotencyKey,
        createdAt: now,
      },
    ]);
    const view = this.toView(storedLink, input.origin);
    if (!view) return { ok: false, code: 'db_unavailable', message: 'Erro interno.' };
    return { ok: true, data: view };
  }

  async updateDestination(input: UpdateDestinationInput): Promise<StoreResult<DynamicLinkView>> {
    if (this.shouldFail()) {
      return { ok: false, code: 'db_unavailable', message: 'Banco indisponível.' };
    }
    const link = this.links.get(input.linkId);
    if (!link || link.ownerUserId !== input.ownerUserId || link.status === 'deleted') {
      return { ok: false, code: 'not_found', message: 'Recurso não encontrado.' };
    }
    if (link.status === 'suspended') {
      return { ok: false, code: 'invalid_transition', message: 'Recurso suspenso.' };
    }
    const list = this.revisions.get(link.id) ?? [];
    if (input.idempotencyKey) {
      const prev = list.find((r) => r.idempotencyKey === input.idempotencyKey);
      if (prev) {
        const view = this.toView(link, input.origin);
        if (view) return { ok: true, data: view };
      }
    }
    if (link.version !== input.expectedVersion) {
      return { ok: false, code: 'version_conflict', message: 'Conflito de versão.' };
    }
    const nextRevNumber = list.reduce((m, r) => Math.max(m, r.revNumber), 0) + 1;
    const revId = crypto.randomUUID();
    const now = new Date().toISOString();
    list.push({
      id: revId,
      linkId: link.id,
      ownerUserId: link.ownerUserId,
      revNumber: nextRevNumber,
      destination: input.destination,
      idempotencyKey: input.idempotencyKey,
      createdAt: now,
    });
    this.revisions.set(link.id, list);
    link.currentRevisionId = revId;
    link.version += 1;
    link.updatedAt = now;
    const view = this.toView(link, input.origin);
    if (!view) return { ok: false, code: 'db_unavailable', message: 'Erro interno.' };
    return { ok: true, data: view };
  }

  async restoreRevision(input: RestoreRevisionInput): Promise<StoreResult<DynamicLinkView>> {
    const detail = await this.getOwnerLinkDetail(input.ownerUserId, input.linkId, input.origin);
    if (!detail.ok) return detail;
    const target = detail.data.history.find((h) => h.id === input.revisionId);
    if (!target) return { ok: false, code: 'not_found', message: 'Revisão não encontrada.' };
    const reval = validateDynamicDestination(target.destination);
    if (!reval.ok) {
      return { ok: false, code: 'invalid_destination', message: reval.error };
    }
    return this.updateDestination({
      ownerUserId: input.ownerUserId,
      linkId: input.linkId,
      expectedVersion: input.expectedVersion,
      destination: reval.destination,
      idempotencyKey: null,
      origin: input.origin,
    });
  }

  async changeStatus(input: StatusChangeInput): Promise<StoreResult<DynamicLinkView>> {
    if (this.shouldFail()) {
      return { ok: false, code: 'db_unavailable', message: 'Banco indisponível.' };
    }
    const link = this.links.get(input.linkId);
    if (!link || link.ownerUserId !== input.ownerUserId || link.status === 'deleted') {
      return { ok: false, code: 'not_found', message: 'Recurso não encontrado.' };
    }
    if (!canTransitionLinkStatus(link.status, input.targetStatus, 'owner')) {
      return { ok: false, code: 'invalid_transition', message: 'Transição não permitida.' };
    }
    link.status = input.targetStatus;
    link.version += 1;
    link.updatedAt = new Date().toISOString();
    const view = this.toView(link, input.origin);
    if (!view) return { ok: false, code: 'db_unavailable', message: 'Erro interno.' };
    return { ok: true, data: view };
  }

  async deleteLink(ownerUserId: string, linkId: string): Promise<StoreResult<{ deleted: true }>> {
    if (this.shouldFail()) {
      return { ok: false, code: 'db_unavailable', message: 'Banco indisponível.' };
    }
    const link = this.links.get(linkId);
    if (!link || link.ownerUserId !== ownerUserId || link.status === 'deleted') {
      return { ok: false, code: 'not_found', message: 'Recurso não encontrado.' };
    }
    link.status = 'deleted';
    link.version += 1;
    const reg = this.publicIds.get(link.publicId);
    if (reg) reg.status = 'tombstone';
    return { ok: true, data: { deleted: true } };
  }

  async resolvePublicId(publicId: string): Promise<StoreResult<ResolvedPublicLink>> {
    if (this.shouldFail()) {
      return { ok: false, code: 'db_unavailable', message: 'Banco indisponível.' };
    }
    const reg = this.publicIds.get(publicId);
    if (!reg) return { ok: false, code: 'not_found', message: 'Não encontrado.' };
    if (reg.status === 'tombstone') {
      return {
        ok: true,
        data: {
          publicId,
          entityId: reg.entityId,
          ownerUserId: reg.ownerUserId,
          revisionId: null,
          status: 'tombstone',
          destination: null,
        },
      };
    }
    const link = this.links.get(reg.entityId);
    if (!link || link.status === 'deleted') {
      return {
        ok: true,
        data: {
          publicId,
          entityId: reg.entityId,
          ownerUserId: reg.ownerUserId,
          revisionId: null,
          status: 'tombstone',
          destination: null,
        },
      };
    }
    if (link.status !== 'active') {
      return {
        ok: true,
        data: {
          publicId,
          entityId: link.id,
          ownerUserId: link.ownerUserId,
          revisionId: link.currentRevisionId,
          status: link.status,
          destination: null,
        },
      };
    }
    const rev = this.getCurrentRevision(link);
    return {
      ok: true,
      data: {
        publicId,
        entityId: link.id,
        ownerUserId: link.ownerUserId,
        revisionId: link.currentRevisionId,
        status: 'active',
        destination: rev?.destination ?? null,
      },
    };
  }

  async incrementDailyMetric(
    entityId: string,
    revisionId: string,
    _ownerUserId: string,
    metricDate: string,
  ): Promise<void> {
    if (this.failMetrics) {
      throw new Error('metrics_down');
    }
    const key = `${entityId}:${revisionId}:${metricDate}`;
    this.dailyMetrics.set(key, (this.dailyMetrics.get(key) ?? 0) + 1);
  }
}
