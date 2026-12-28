import {
  buildCanonicalShortUrl,
  canTransitionLinkStatus,
  encodePublicIdFromBytes,
  LIKIFY_QUOTAS,
  normalizeQrColor,
  validateDynamicDestination,
  type DynamicDestination,
  type DynamicLinkDetailView,
  type DynamicLinkStatus,
  type DynamicLinkView,
  type LinkRevisionView,
} from '../src/domain/links';
import type { QrColorHex } from '../src/domain/qr';
import { withResolverTransaction, withUserTransaction, type DbEnv } from './db';

export type StoreErrorCode =
  | 'not_found'
  | 'quota_exceeded'
  | 'version_conflict'
  | 'invalid_transition'
  | 'invalid_destination'
  | 'db_unavailable';

export type StoreResult<T> =
  | { readonly ok: true; readonly data: T }
  | { readonly ok: false; readonly code: StoreErrorCode; readonly message: string };

export interface CreateLinkInput {
  readonly ownerUserId: string;
  readonly name: string;
  readonly qrColor: QrColorHex;
  readonly destination: DynamicDestination;
  readonly idempotencyKey: string | null;
  readonly origin: string;
}

export interface UpdateDestinationInput {
  readonly ownerUserId: string;
  readonly linkId: string;
  readonly expectedVersion: number;
  readonly destination: DynamicDestination;
  readonly idempotencyKey: string | null;
  readonly origin: string;
}

export interface RestoreRevisionInput {
  readonly ownerUserId: string;
  readonly linkId: string;
  readonly revisionId: string;
  readonly expectedVersion: number;
  readonly origin: string;
}

export interface StatusChangeInput {
  readonly ownerUserId: string;
  readonly linkId: string;
  readonly targetStatus: 'active' | 'paused';
  readonly origin: string;
}

export interface ResolvedPublicLink {
  readonly publicId: string;
  readonly entityId: string;
  readonly ownerUserId: string;
  readonly revisionId: string | null;
  readonly status: DynamicLinkStatus | 'tombstone';
  readonly destination: DynamicDestination | null;
}

export interface LinksStore {
  listOwnerLinks(ownerUserId: string, origin: string): Promise<StoreResult<DynamicLinkView[]>>;
  getOwnerLinkDetail(
    ownerUserId: string,
    linkId: string,
    origin: string,
  ): Promise<StoreResult<DynamicLinkDetailView>>;
  createLink(input: CreateLinkInput): Promise<StoreResult<DynamicLinkView>>;
  updateDestination(input: UpdateDestinationInput): Promise<StoreResult<DynamicLinkView>>;
  restoreRevision(input: RestoreRevisionInput): Promise<StoreResult<DynamicLinkView>>;
  changeStatus(input: StatusChangeInput): Promise<StoreResult<DynamicLinkView>>;
  deleteLink(ownerUserId: string, linkId: string): Promise<StoreResult<{ deleted: true }>>;
  resolvePublicId(publicId: string): Promise<StoreResult<ResolvedPublicLink>>;
  incrementDailyMetric(
    entityId: string,
    revisionId: string,
    ownerUserId: string,
    metricDate: string,
  ): Promise<void>;
}

function generatePublicId(): string {
  const bytes = new Uint8Array(16); // 128 bits -> 22 base64url chars
  crypto.getRandomValues(bytes);
  return encodePublicIdFromBytes(bytes);
}

function serializeDestination(dest: DynamicDestination): Record<string, unknown> {
  return { ...dest };
}

function parseDestinationRow(
  destType: string,
  payload: Record<string, unknown> | null,
): DynamicDestination | null {
  if (!payload) return null;
  const candidate = { ...payload, type: destType };
  const validated = validateDynamicDestination(candidate);
  return validated.ok ? validated.destination : null;
}

function toIso(value: unknown): string {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'string') return value;
  return new Date(0).toISOString();
}

export class PgLinksStore implements LinksStore {
  constructor(private readonly env: DbEnv) {}

  async listOwnerLinks(
    ownerUserId: string,
    origin: string,
  ): Promise<StoreResult<DynamicLinkView[]>> {
    try {
      const rows = await withUserTransaction(this.env, ownerUserId, async (client) => {
        const res = await client.query<{
          id: string;
          public_id: string;
          name: string;
          status: DynamicLinkStatus;
          version: number;
          qr_color: string;
          current_revision_id: string;
          dest_type: string;
          dest_payload: Record<string, unknown>;
          total_hits: string | number;
          created_at: Date;
          updated_at: Date;
        }>(
          `SELECT l.id, l.public_id, l.name, l.status, l.version, l.qr_color,
                  l.current_revision_id, r.dest_type, r.dest_payload,
                  COALESCE(m.hits, 0) AS total_hits,
                  l.created_at, l.updated_at
             FROM likify_dynamic_links l
             JOIN likify_link_revisions r ON r.id = l.current_revision_id
             LEFT JOIN (
               SELECT entity_id, SUM(hits_count) AS hits
                 FROM likify_daily_metrics
                GROUP BY entity_id
             ) m ON m.entity_id = l.id
            WHERE l.owner_user_id = $1 AND l.status <> 'deleted'
            ORDER BY l.updated_at DESC`,
          [ownerUserId],
        );
        return res.rows;
      });

      const views: DynamicLinkView[] = [];
      for (const row of rows) {
        const dest = parseDestinationRow(row.dest_type, row.dest_payload);
        if (!dest) continue;
        views.push({
          id: row.id,
          publicId: row.public_id,
          canonicalUrl: buildCanonicalShortUrl(origin, row.public_id),
          name: row.name,
          status: row.status,
          version: row.version,
          qrColor: normalizeQrColor(row.qr_color),
          currentRevisionId: row.current_revision_id,
          destination: dest,
          totalHits: Number(row.total_hits ?? 0),
          createdAt: toIso(row.created_at),
          updatedAt: toIso(row.updated_at),
        });
      }
      return { ok: true, data: views };
    } catch {
      return {
        ok: false,
        code: 'db_unavailable',
        message: 'Banco de dados temporariamente indisponível.',
      };
    }
  }

  async getOwnerLinkDetail(
    ownerUserId: string,
    linkId: string,
    origin: string,
  ): Promise<StoreResult<DynamicLinkDetailView>> {
    try {
      return await withUserTransaction(this.env, ownerUserId, async (client) => {
        const linkRes = await client.query<{
          id: string;
          public_id: string;
          name: string;
          status: DynamicLinkStatus;
          version: number;
          qr_color: string;
          current_revision_id: string;
          dest_type: string;
          dest_payload: Record<string, unknown>;
          total_hits: string | number;
          created_at: Date;
          updated_at: Date;
        }>(
          `SELECT l.id, l.public_id, l.name, l.status, l.version, l.qr_color,
                  l.current_revision_id, r.dest_type, r.dest_payload,
                  COALESCE((SELECT SUM(hits_count) FROM likify_daily_metrics WHERE entity_id = l.id), 0) AS total_hits,
                  l.created_at, l.updated_at
             FROM likify_dynamic_links l
             JOIN likify_link_revisions r ON r.id = l.current_revision_id
            WHERE l.id = $1 AND l.owner_user_id = $2 AND l.status <> 'deleted'
            LIMIT 1`,
          [linkId, ownerUserId],
        );
        const row = linkRes.rows[0];
        if (!row) {
          return { ok: false, code: 'not_found', message: 'Recurso não encontrado.' };
        }
        const dest = parseDestinationRow(row.dest_type, row.dest_payload);
        if (!dest) {
          return {
            ok: false,
            code: 'invalid_destination',
            message: 'Revisão armazenada inválida.',
          };
        }

        const revRes = await client.query<{
          id: string;
          link_id: string;
          rev_number: number;
          dest_type: string;
          dest_payload: Record<string, unknown>;
          created_at: Date;
        }>(
          `SELECT id, link_id, rev_number, dest_type, dest_payload, created_at
             FROM likify_link_revisions
            WHERE link_id = $1 AND owner_user_id = $2
            ORDER BY rev_number DESC
            LIMIT $3`,
          [linkId, ownerUserId, LIKIFY_QUOTAS.MAX_REVISIONS_DISPLAY],
        );

        const history: LinkRevisionView[] = [];
        for (const rev of revRes.rows) {
          const parsedDest = parseDestinationRow(rev.dest_type, rev.dest_payload);
          if (!parsedDest) continue;
          history.push({
            id: rev.id,
            linkId: rev.link_id,
            revNumber: rev.rev_number,
            destination: parsedDest,
            createdAt: toIso(rev.created_at),
          });
        }

        return {
          ok: true,
          data: {
            link: {
              id: row.id,
              publicId: row.public_id,
              canonicalUrl: buildCanonicalShortUrl(origin, row.public_id),
              name: row.name,
              status: row.status,
              version: row.version,
              qrColor: normalizeQrColor(row.qr_color),
              currentRevisionId: row.current_revision_id,
              destination: dest,
              totalHits: Number(row.total_hits ?? 0),
              createdAt: toIso(row.created_at),
              updatedAt: toIso(row.updated_at),
            },
            history,
          },
        };
      });
    } catch {
      return {
        ok: false,
        code: 'db_unavailable',
        message: 'Banco de dados temporariamente indisponível.',
      };
    }
  }

  async createLink(input: CreateLinkInput): Promise<StoreResult<DynamicLinkView>> {
    try {
      return await withUserTransaction(this.env, input.ownerUserId, async (client) => {
        // Serialize quota checks per owner inside this transaction
        await client.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [
          `likify_quota:${input.ownerUserId}`,
        ]);

        if (input.idempotencyKey) {
          const existingRes = await client.query<{
            id: string;
            public_id: string;
            name: string;
            status: DynamicLinkStatus;
            version: number;
            qr_color: string;
            current_revision_id: string;
            dest_type: string;
            dest_payload: Record<string, unknown>;
            created_at: Date;
            updated_at: Date;
          }>(
            `SELECT l.id, l.public_id, l.name, l.status, l.version, l.qr_color,
                    l.current_revision_id, r.dest_type, r.dest_payload,
                    l.created_at, l.updated_at
               FROM likify_dynamic_links l
               JOIN likify_link_revisions r ON r.id = l.current_revision_id
              WHERE l.owner_user_id = $1 AND l.idempotency_key = $2
              LIMIT 1`,
            [input.ownerUserId, input.idempotencyKey],
          );
          const existing = existingRes.rows[0];
          if (existing) {
            const dest = parseDestinationRow(existing.dest_type, existing.dest_payload);
            if (dest) {
              return {
                ok: true,
                data: {
                  id: existing.id,
                  publicId: existing.public_id,
                  canonicalUrl: buildCanonicalShortUrl(input.origin, existing.public_id),
                  name: existing.name,
                  status: existing.status,
                  version: existing.version,
                  qrColor: normalizeQrColor(existing.qr_color),
                  currentRevisionId: existing.current_revision_id,
                  destination: dest,
                  totalHits: 0,
                  createdAt: toIso(existing.created_at),
                  updatedAt: toIso(existing.updated_at),
                },
              };
            }
          }
        }

        const countRes = await client.query<{ total: number }>(
          `SELECT COUNT(*)::int AS total
             FROM likify_dynamic_links
            WHERE owner_user_id = $1 AND status <> 'deleted'`,
          [input.ownerUserId],
        );
        const used = countRes.rows[0]?.total ?? 0;
        if (used >= LIKIFY_QUOTAS.MAX_DYNAMIC_LINKS) {
          return {
            ok: false,
            code: 'quota_exceeded',
            message: `Limite beta atingido: até ${LIKIFY_QUOTAS.MAX_DYNAMIC_LINKS} QR Codes dinâmicos por conta.`,
          };
        }

        const linkId = crypto.randomUUID();
        let publicId = '';
        for (let attempt = 0; attempt < 5; attempt += 1) {
          const candidate = generatePublicId();
          const ins = await client.query(
            `INSERT INTO likify_public_ids (public_id, entity_kind, entity_id, owner_user_id, status)
             VALUES ($1, 'dynamic_link', $2, $3, 'active')
             ON CONFLICT (public_id) DO NOTHING
             RETURNING public_id`,
            [candidate, linkId, input.ownerUserId],
          );
          if (ins.rows.length === 1) {
            publicId = candidate;
            break;
          }
        }
        if (!publicId) {
          return {
            ok: false,
            code: 'db_unavailable',
            message: 'Não foi possível reservar identificador único.',
          };
        }

        await client.query(
          `INSERT INTO likify_dynamic_links (id, public_id, owner_user_id, name, status, version, qr_color, idempotency_key)
           VALUES ($1, $2, $3, $4, 'active', 1, $5, $6)`,
          [linkId, publicId, input.ownerUserId, input.name, input.qrColor, input.idempotencyKey],
        );

        const revRes = await client.query<{ id: string; created_at: Date }>(
          `INSERT INTO likify_link_revisions (link_id, owner_user_id, rev_number, dest_type, dest_payload, actor_user_id, idempotency_key)
           VALUES ($1, $2, 1, $3, $4::jsonb, $2, $5)
           RETURNING id, created_at`,
          [
            linkId,
            input.ownerUserId,
            input.destination.type,
            JSON.stringify(serializeDestination(input.destination)),
            input.idempotencyKey,
          ],
        );
        const rev = revRes.rows[0];
        if (!rev) {
          throw new Error('revision_insert_failed');
        }

        await client.query(
          `UPDATE likify_dynamic_links SET current_revision_id = $1 WHERE id = $2 AND owner_user_id = $3`,
          [rev.id, linkId, input.ownerUserId],
        );

        await client.query(
          `INSERT INTO likify_audit_events (owner_user_id, entity_id, actor_user_id, action, metadata)
           VALUES ($1, $2, $1, 'link_created', $3::jsonb)`,
          [input.ownerUserId, linkId, JSON.stringify({ destType: input.destination.type })],
        );

        const createdAt = toIso(rev.created_at);
        return {
          ok: true,
          data: {
            id: linkId,
            publicId,
            canonicalUrl: buildCanonicalShortUrl(input.origin, publicId),
            name: input.name,
            status: 'active',
            version: 1,
            qrColor: input.qrColor,
            currentRevisionId: rev.id,
            destination: input.destination,
            totalHits: 0,
            createdAt,
            updatedAt: createdAt,
          },
        };
      });
    } catch {
      return {
        ok: false,
        code: 'db_unavailable',
        message: 'Banco de dados temporariamente indisponível.',
      };
    }
  }

  async updateDestination(input: UpdateDestinationInput): Promise<StoreResult<DynamicLinkView>> {
    try {
      return await withUserTransaction(this.env, input.ownerUserId, async (client) => {
        const curRes = await client.query<{
          id: string;
          public_id: string;
          name: string;
          status: DynamicLinkStatus;
          version: number;
          qr_color: string;
          current_revision_id: string;
          created_at: Date;
        }>(
          `SELECT id, public_id, name, status, version, qr_color, current_revision_id, created_at
             FROM likify_dynamic_links
            WHERE id = $1 AND owner_user_id = $2 AND status <> 'deleted'
            FOR UPDATE`,
          [input.linkId, input.ownerUserId],
        );
        const cur = curRes.rows[0];
        if (!cur) {
          return { ok: false, code: 'not_found', message: 'Recurso não encontrado.' };
        }
        if (cur.status === 'suspended') {
          return {
            ok: false,
            code: 'invalid_transition',
            message: 'Este recurso está suspenso pela moderação e não pode ser editado.',
          };
        }

        if (input.idempotencyKey) {
          const idemRes = await client.query<{
            id: string;
            dest_type: string;
            dest_payload: Record<string, unknown>;
            created_at: Date;
          }>(
            `SELECT id, dest_type, dest_payload, created_at
               FROM likify_link_revisions
              WHERE owner_user_id = $1 AND link_id = $2 AND idempotency_key = $3
              LIMIT 1`,
            [input.ownerUserId, input.linkId, input.idempotencyKey],
          );
          const idem = idemRes.rows[0];
          if (idem) {
            const d = parseDestinationRow(idem.dest_type, idem.dest_payload);
            if (d) {
              return {
                ok: true,
                data: {
                  id: cur.id,
                  publicId: cur.public_id,
                  canonicalUrl: buildCanonicalShortUrl(input.origin, cur.public_id),
                  name: cur.name,
                  status: cur.status,
                  version: cur.version,
                  qrColor: normalizeQrColor(cur.qr_color),
                  currentRevisionId: idem.id,
                  destination: d,
                  totalHits: 0,
                  createdAt: toIso(cur.created_at),
                  updatedAt: toIso(idem.created_at),
                },
              };
            }
          }
        }

        if (cur.version !== input.expectedVersion) {
          return {
            ok: false,
            code: 'version_conflict',
            message:
              'Este QR Code foi alterado em outra aba ou sessão. Recarregue os dados antes de salvar.',
          };
        }

        const nextRevRes = await client.query<{ next_rev: number }>(
          `SELECT COALESCE(MAX(rev_number), 0)::int + 1 AS next_rev
             FROM likify_link_revisions
            WHERE link_id = $1 AND owner_user_id = $2`,
          [input.linkId, input.ownerUserId],
        );
        const nextRev = nextRevRes.rows[0]?.next_rev ?? 1;

        const revRes = await client.query<{ id: string; created_at: Date }>(
          `INSERT INTO likify_link_revisions (link_id, owner_user_id, rev_number, dest_type, dest_payload, actor_user_id, idempotency_key)
           VALUES ($1, $2, $3, $4, $5::jsonb, $2, $6)
           RETURNING id, created_at`,
          [
            input.linkId,
            input.ownerUserId,
            nextRev,
            input.destination.type,
            JSON.stringify(serializeDestination(input.destination)),
            input.idempotencyKey,
          ],
        );
        const rev = revRes.rows[0];
        if (!rev) throw new Error('revision_insert_failed');

        const nextVersion = cur.version + 1;
        await client.query(
          `UPDATE likify_dynamic_links
              SET current_revision_id = $1, version = $2
            WHERE id = $3 AND owner_user_id = $4 AND version = $5`,
          [rev.id, nextVersion, input.linkId, input.ownerUserId, cur.version],
        );

        await client.query(
          `INSERT INTO likify_audit_events (owner_user_id, entity_id, actor_user_id, action, metadata)
           VALUES ($1, $2, $1, 'destination_updated', $3::jsonb)`,
          [
            input.ownerUserId,
            input.linkId,
            JSON.stringify({ revNumber: nextRev, destType: input.destination.type }),
          ],
        );

        return {
          ok: true,
          data: {
            id: cur.id,
            publicId: cur.public_id,
            canonicalUrl: buildCanonicalShortUrl(input.origin, cur.public_id),
            name: cur.name,
            status: cur.status,
            version: nextVersion,
            qrColor: normalizeQrColor(cur.qr_color),
            currentRevisionId: rev.id,
            destination: input.destination,
            totalHits: 0,
            createdAt: toIso(cur.created_at),
            updatedAt: toIso(rev.created_at),
          },
        };
      });
    } catch {
      return {
        ok: false,
        code: 'db_unavailable',
        message: 'Banco de dados temporariamente indisponível.',
      };
    }
  }

  async restoreRevision(input: RestoreRevisionInput): Promise<StoreResult<DynamicLinkView>> {
    const detail = await this.getOwnerLinkDetail(input.ownerUserId, input.linkId, input.origin);
    if (!detail.ok) return detail;
    const targetRev = detail.data.history.find((h) => h.id === input.revisionId);
    if (!targetRev) {
      return { ok: false, code: 'not_found', message: 'Revisão não encontrada.' };
    }
    const revalidated = validateDynamicDestination(targetRev.destination);
    if (!revalidated.ok) {
      return {
        ok: false,
        code: 'invalid_destination',
        message: 'A revisão selecionada não atende mais às políticas de segurança.',
      };
    }
    return this.updateDestination({
      ownerUserId: input.ownerUserId,
      linkId: input.linkId,
      expectedVersion: input.expectedVersion,
      destination: revalidated.destination,
      idempotencyKey: null,
      origin: input.origin,
    });
  }

  async changeStatus(input: StatusChangeInput): Promise<StoreResult<DynamicLinkView>> {
    try {
      return await withUserTransaction(this.env, input.ownerUserId, async (client) => {
        const res = await client.query<{
          id: string;
          public_id: string;
          name: string;
          status: DynamicLinkStatus;
          version: number;
          qr_color: string;
          current_revision_id: string;
          dest_type: string;
          dest_payload: Record<string, unknown>;
          created_at: Date;
          updated_at: Date;
        }>(
          `SELECT l.id, l.public_id, l.name, l.status, l.version, l.qr_color,
                  l.current_revision_id, r.dest_type, r.dest_payload,
                  l.created_at, l.updated_at
             FROM likify_dynamic_links l
             JOIN likify_link_revisions r ON r.id = l.current_revision_id
            WHERE l.id = $1 AND l.owner_user_id = $2 AND l.status <> 'deleted'
            FOR UPDATE OF l`,
          [input.linkId, input.ownerUserId],
        );
        const cur = res.rows[0];
        if (!cur) {
          return { ok: false, code: 'not_found', message: 'Recurso não encontrado.' };
        }
        if (!canTransitionLinkStatus(cur.status, input.targetStatus, 'owner')) {
          return {
            ok: false,
            code: 'invalid_transition',
            message:
              cur.status === 'suspended'
                ? 'Este recurso foi suspenso pela moderação e não pode ser reativado pelo proprietário.'
                : 'Transição de estado não permitida.',
          };
        }
        const nextVersion = cur.version + 1;
        const upd = await client.query<{ updated_at: Date }>(
          `UPDATE likify_dynamic_links
              SET status = $1, version = $2
            WHERE id = $3 AND owner_user_id = $4
            RETURNING updated_at`,
          [input.targetStatus, nextVersion, input.linkId, input.ownerUserId],
        );
        const action = input.targetStatus === 'paused' ? 'link_paused' : 'link_reactivated';
        await client.query(
          `INSERT INTO likify_audit_events (owner_user_id, entity_id, actor_user_id, action)
           VALUES ($1, $2, $1, $3)`,
          [input.ownerUserId, input.linkId, action],
        );
        const dest = parseDestinationRow(cur.dest_type, cur.dest_payload);
        if (!dest) {
          return {
            ok: false,
            code: 'invalid_destination',
            message: 'Destino armazenado inválido.',
          };
        }
        return {
          ok: true,
          data: {
            id: cur.id,
            publicId: cur.public_id,
            canonicalUrl: buildCanonicalShortUrl(input.origin, cur.public_id),
            name: cur.name,
            status: input.targetStatus,
            version: nextVersion,
            qrColor: normalizeQrColor(cur.qr_color),
            currentRevisionId: cur.current_revision_id,
            destination: dest,
            totalHits: 0,
            createdAt: toIso(cur.created_at),
            updatedAt: toIso(upd.rows[0]?.updated_at),
          },
        };
      });
    } catch {
      return {
        ok: false,
        code: 'db_unavailable',
        message: 'Banco de dados temporariamente indisponível.',
      };
    }
  }

  async deleteLink(ownerUserId: string, linkId: string): Promise<StoreResult<{ deleted: true }>> {
    try {
      return await withUserTransaction(this.env, ownerUserId, async (client) => {
        const res = await client.query<{
          id: string;
          public_id: string;
          status: DynamicLinkStatus;
        }>(
          `SELECT id, public_id, status
             FROM likify_dynamic_links
            WHERE id = $1 AND owner_user_id = $2 AND status <> 'deleted'
            FOR UPDATE`,
          [linkId, ownerUserId],
        );
        const cur = res.rows[0];
        if (!cur) {
          return { ok: false, code: 'not_found', message: 'Recurso não encontrado.' };
        }
        await client.query(
          `UPDATE likify_dynamic_links
              SET status = 'deleted', deleted_at = now(), version = version + 1
            WHERE id = $1 AND owner_user_id = $2`,
          [linkId, ownerUserId],
        );
        await client.query(
          `UPDATE likify_public_ids
              SET status = 'tombstone', deleted_at = now()
            WHERE public_id = $1 AND owner_user_id = $2`,
          [cur.public_id, ownerUserId],
        );
        await client.query(
          `INSERT INTO likify_audit_events (owner_user_id, entity_id, actor_user_id, action)
           VALUES ($1, $2, $1, 'link_deleted')`,
          [ownerUserId, linkId],
        );
        return { ok: true, data: { deleted: true } };
      });
    } catch {
      return {
        ok: false,
        code: 'db_unavailable',
        message: 'Banco de dados temporariamente indisponível.',
      };
    }
  }

  async resolvePublicId(publicId: string): Promise<StoreResult<ResolvedPublicLink>> {
    try {
      return await withResolverTransaction(this.env, async (client) => {
        const regRes = await client.query<{
          public_id: string;
          entity_id: string;
          owner_user_id: string;
          status: 'active' | 'tombstone';
        }>(
          `SELECT public_id, entity_id, owner_user_id, status
             FROM likify_public_ids
            WHERE public_id = $1
            LIMIT 1`,
          [publicId],
        );
        const reg = regRes.rows[0];
        if (!reg) {
          return { ok: false, code: 'not_found', message: 'Não encontrado.' };
        }
        if (reg.status === 'tombstone') {
          return {
            ok: true,
            data: {
              publicId: reg.public_id,
              entityId: reg.entity_id,
              ownerUserId: reg.owner_user_id,
              revisionId: null,
              status: 'tombstone',
              destination: null,
            },
          };
        }

        const linkRes = await client.query<{
          status: DynamicLinkStatus;
          current_revision_id: string | null;
          dest_type: string | null;
          dest_payload: Record<string, unknown> | null;
        }>(
          `SELECT l.status, l.current_revision_id, r.dest_type, r.dest_payload
             FROM likify_dynamic_links l
             LEFT JOIN likify_link_revisions r ON r.id = l.current_revision_id
            WHERE l.id = $1
            LIMIT 1`,
          [reg.entity_id],
        );
        const link = linkRes.rows[0];
        if (!link || link.status === 'deleted') {
          return {
            ok: true,
            data: {
              publicId: reg.public_id,
              entityId: reg.entity_id,
              ownerUserId: reg.owner_user_id,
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
              publicId: reg.public_id,
              entityId: reg.entity_id,
              ownerUserId: reg.owner_user_id,
              revisionId: link.current_revision_id,
              status: link.status,
              destination: null,
            },
          };
        }

        const dest = link.dest_type ? parseDestinationRow(link.dest_type, link.dest_payload) : null;
        return {
          ok: true,
          data: {
            publicId: reg.public_id,
            entityId: reg.entity_id,
            ownerUserId: reg.owner_user_id,
            revisionId: link.current_revision_id,
            status: 'active',
            destination: dest,
          },
        };
      });
    } catch {
      return {
        ok: false,
        code: 'db_unavailable',
        message: 'Serviço temporariamente indisponível.',
      };
    }
  }

  async incrementDailyMetric(
    entityId: string,
    revisionId: string,
    ownerUserId: string,
    metricDate: string,
  ): Promise<void> {
    await withResolverTransaction(this.env, async (client) => {
      await client.query(
        `INSERT INTO likify_daily_metrics (entity_id, revision_id, owner_user_id, metric_date, hits_count)
         VALUES ($1, $2, $3, $4::date, 1)
         ON CONFLICT (entity_id, revision_id, metric_date)
         DO UPDATE SET hits_count = likify_daily_metrics.hits_count + 1`,
        [entityId, revisionId, ownerUserId, metricDate],
      );
    });
  }
}
