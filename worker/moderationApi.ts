import { MODERATION_REASONS, type ModerationReason } from '../src/domain/profiles';
import { assertSameOrigin } from './auth';
import type { ProfilesStore } from './profilesStore';

async function hashIp(ip: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(`likify_report_ip:${ip}`),
  );
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

export async function handleSubmitReport(
  request: Request,
  url: URL,
  store: ProfilesStore,
  json: (payload: unknown, status?: number) => Response,
): Promise<Response> {
  const csrfErr = assertSameOrigin(request, url, json);
  if (csrfErr) return csrfErr;

  const ct = request.headers.get('Content-Type') ?? '';
  if (!ct.includes('application/json')) {
    return json({ error: 'Corpo JSON inválido.' }, 400);
  }
  let body: Record<string, unknown>;
  try {
    const parsed: unknown = await request.json();
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      return json({ error: 'Corpo JSON inválido.' }, 400);
    }
    body = parsed as Record<string, unknown>;
  } catch {
    return json({ error: 'Corpo JSON inválido.' }, 400);
  }

  const rawId = typeof body.publicId === 'string' ? body.publicId.trim() : '';
  const extractedId = rawId.includes('/') ? (rawId.split('/').filter(Boolean).pop() ?? '') : rawId;
  if (!/^[A-Za-z0-9_-]{4,64}$/.test(extractedId)) {
    return json({ error: 'Informe um código ou link válido do Likify.' }, 422);
  }

  const reasonRaw = typeof body.reason === 'string' ? body.reason.trim() : '';
  if (!(MODERATION_REASONS as readonly string[]).includes(reasonRaw)) {
    return json({ error: 'Selecione um motivo de denúncia válido.' }, 422);
  }
  const details = typeof body.details === 'string' ? body.details.trim().slice(0, 1000) : '';

  const clientIp =
    request.headers.get('CF-Connecting-IP') ??
    request.headers.get('X-Forwarded-For')?.split(',')[0]?.trim() ??
    'local-unknown';
  const reporterIpHash = await hashIp(clientIp);

  const res = await store.submitModerationReport({
    publicId: extractedId,
    reason: reasonRaw as ModerationReason,
    details,
    reporterIpHash,
  });

  if (!res.ok) {
    return json({ error: 'Não foi possível registrar a denúncia agora.' }, 503);
  }
  if ('rateLimited' in res.data) {
    return json({ error: 'Muitas denúncias enviadas recentemente. Aguarde alguns minutos.' }, 429);
  }

  return json(
    {
      ok: true,
      message: 'Denúncia recebida para análise. Obrigado por ajudar a manter o Likify seguro.',
    },
    201,
  );
}
