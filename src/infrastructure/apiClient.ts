import type {
  AuthUser,
  DynamicDestination,
  DynamicLinkDetailView,
  DynamicLinkView,
  LinkSummaryQuota,
} from '../domain/links';
import type { MediaKind } from '../domain/media';
import type {
  ModerationReason,
  ProfileData,
  ProfileDetailView,
  ProfileKind,
  ProfileView,
} from '../domain/profiles';
import type { QrColorHex } from '../domain/qr';

export interface AuthMeResponse {
  readonly authenticated: boolean;
  readonly ssoConfigured: boolean;
  readonly user: AuthUser | null;
}

export type ApiResult<T> =
  | { readonly ok: true; readonly data: T; readonly status: number }
  | {
      readonly ok: false;
      readonly error: string;
      readonly status: number;
      readonly field?: string;
    };

async function parseApiResponse<T>(res: Response): Promise<ApiResult<T>> {
  const contentType = res.headers.get('Content-Type') ?? '';
  if (!contentType.includes('application/json')) {
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        error:
          res.status === 404
            ? 'API indisponível neste ambiente estático.'
            : 'Falha ao comunicar com o servidor.',
      };
    }
    return { ok: false, status: res.status, error: 'Resposta inesperada do servidor.' };
  }
  const data = (await res.json()) as Record<string, unknown>;
  if (!res.ok) {
    const errText =
      typeof data.error === 'string' ? data.error : 'Não foi possível concluir a operação.';
    const field = typeof data.field === 'string' ? data.field : undefined;
    return field
      ? { ok: false, status: res.status, error: errText, field }
      : { ok: false, status: res.status, error: errText };
  }
  return { ok: true, status: res.status, data: data as T };
}

export async function fetchAuthMe(): Promise<AuthMeResponse> {
  try {
    const res = await fetch('/api/v1/auth/me', { credentials: 'same-origin' });
    const parsed = await parseApiResponse<AuthMeResponse>(res);
    if (!parsed.ok) {
      return { authenticated: false, ssoConfigured: false, user: null };
    }
    return parsed.data;
  } catch {
    return { authenticated: false, ssoConfigured: false, user: null };
  }
}

export async function logoutSession(): Promise<ApiResult<{ ok: true }>> {
  try {
    const res = await fetch('/api/v1/auth/logout', {
      method: 'POST',
      credentials: 'same-origin',
    });
    return parseApiResponse<{ ok: true }>(res);
  } catch {
    return { ok: false, status: 0, error: 'Falha de rede ao encerrar sessão.' };
  }
}

export async function listDynamicLinks(): Promise<
  ApiResult<{ readonly links: DynamicLinkView[]; readonly quota: LinkSummaryQuota }>
> {
  try {
    const res = await fetch('/api/v1/links', { credentials: 'same-origin' });
    return parseApiResponse(res);
  } catch {
    return { ok: false, status: 0, error: 'Falha de rede ao carregar seus recursos.' };
  }
}

export async function getDynamicLinkDetail(
  linkId: string,
): Promise<ApiResult<DynamicLinkDetailView>> {
  try {
    const res = await fetch(`/api/v1/links/${encodeURIComponent(linkId)}`, {
      credentials: 'same-origin',
    });
    return parseApiResponse(res);
  } catch {
    return { ok: false, status: 0, error: 'Falha de rede ao carregar o histórico.' };
  }
}

export async function createDynamicLink(input: {
  readonly name: string;
  readonly qrColor: QrColorHex;
  readonly destination: DynamicDestination;
  readonly idempotencyKey?: string;
}): Promise<ApiResult<{ readonly link: DynamicLinkView }>> {
  try {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (input.idempotencyKey) {
      headers['Idempotency-Key'] = input.idempotencyKey;
    }
    const res = await fetch('/api/v1/links', {
      method: 'POST',
      credentials: 'same-origin',
      headers,
      body: JSON.stringify({
        name: input.name,
        qrColor: input.qrColor,
        destination: input.destination,
      }),
    });
    return parseApiResponse(res);
  } catch {
    return { ok: false, status: 0, error: 'Falha de rede ao publicar o QR Code dinâmico.' };
  }
}

export async function updateLinkDestination(input: {
  readonly linkId: string;
  readonly expectedVersion: number;
  readonly destination: DynamicDestination;
  readonly idempotencyKey?: string;
}): Promise<ApiResult<{ readonly link: DynamicLinkView }>> {
  try {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (input.idempotencyKey) {
      headers['Idempotency-Key'] = input.idempotencyKey;
    }
    const res = await fetch(`/api/v1/links/${encodeURIComponent(input.linkId)}/destination`, {
      method: 'PUT',
      credentials: 'same-origin',
      headers,
      body: JSON.stringify({
        expectedVersion: input.expectedVersion,
        destination: input.destination,
      }),
    });
    return parseApiResponse(res);
  } catch {
    return { ok: false, status: 0, error: 'Falha de rede ao atualizar o destino.' };
  }
}

export async function restoreLinkRevision(input: {
  readonly linkId: string;
  readonly revisionId: string;
  readonly expectedVersion: number;
}): Promise<ApiResult<{ readonly link: DynamicLinkView }>> {
  try {
    const res = await fetch(`/api/v1/links/${encodeURIComponent(input.linkId)}/restore`, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        revisionId: input.revisionId,
        expectedVersion: input.expectedVersion,
      }),
    });
    return parseApiResponse(res);
  } catch {
    return { ok: false, status: 0, error: 'Falha de rede ao restaurar revisão.' };
  }
}

export async function setLinkPaused(
  linkId: string,
  paused: boolean,
): Promise<ApiResult<{ readonly link: DynamicLinkView }>> {
  const suffix = paused ? 'pause' : 'reactivate';
  try {
    const res = await fetch(`/api/v1/links/${encodeURIComponent(linkId)}/${suffix}`, {
      method: 'POST',
      credentials: 'same-origin',
    });
    return parseApiResponse(res);
  } catch {
    return { ok: false, status: 0, error: 'Falha de rede ao alterar status do recurso.' };
  }
}

export async function deleteDynamicLink(
  linkId: string,
): Promise<ApiResult<{ readonly ok: true; readonly deleted: true }>> {
  try {
    const res = await fetch(`/api/v1/links/${encodeURIComponent(linkId)}`, {
      method: 'DELETE',
      credentials: 'same-origin',
    });
    return parseApiResponse(res);
  } catch {
    return { ok: false, status: 0, error: 'Falha de rede ao excluir o recurso.' };
  }
}

export async function listProfiles(): Promise<ApiResult<{ readonly profiles: ProfileView[] }>> {
  try {
    const res = await fetch('/api/v1/profiles', { credentials: 'same-origin' });
    return parseApiResponse(res);
  } catch {
    return { ok: false, status: 0, error: 'Falha de rede ao carregar perfis.' };
  }
}

export async function getProfileDetail(profileId: string): Promise<ApiResult<ProfileDetailView>> {
  try {
    const res = await fetch(`/api/v1/profiles/${encodeURIComponent(profileId)}`, {
      credentials: 'same-origin',
    });
    return parseApiResponse(res);
  } catch {
    return { ok: false, status: 0, error: 'Falha de rede ao carregar perfil.' };
  }
}

export async function createProfile(
  kind: ProfileKind,
  data: ProfileData,
): Promise<ApiResult<{ readonly profile: ProfileView }>> {
  try {
    const res = await fetch('/api/v1/profiles', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind, data }),
    });
    return parseApiResponse(res);
  } catch {
    return { ok: false, status: 0, error: 'Falha de rede ao publicar perfil.' };
  }
}

export async function updateProfile(
  profileId: string,
  expectedVersion: number,
  data: ProfileData,
): Promise<ApiResult<{ readonly profile: ProfileView }>> {
  try {
    const res = await fetch(`/api/v1/profiles/${encodeURIComponent(profileId)}`, {
      method: 'PUT',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ expectedVersion, data }),
    });
    return parseApiResponse(res);
  } catch {
    return { ok: false, status: 0, error: 'Falha de rede ao salvar alterações.' };
  }
}

export async function setProfilePaused(
  profileId: string,
  paused: boolean,
): Promise<ApiResult<{ readonly profile: ProfileView }>> {
  const suffix = paused ? 'pause' : 'reactivate';
  try {
    const res = await fetch(`/api/v1/profiles/${encodeURIComponent(profileId)}/${suffix}`, {
      method: 'POST',
      credentials: 'same-origin',
    });
    return parseApiResponse(res);
  } catch {
    return { ok: false, status: 0, error: 'Falha de rede ao alterar status do perfil.' };
  }
}

export async function deleteProfile(
  profileId: string,
): Promise<ApiResult<{ readonly ok: true; readonly deleted: true }>> {
  try {
    const res = await fetch(`/api/v1/profiles/${encodeURIComponent(profileId)}`, {
      method: 'DELETE',
      credentials: 'same-origin',
    });
    return parseApiResponse(res);
  } catch {
    return { ok: false, status: 0, error: 'Falha de rede ao excluir o perfil.' };
  }
}

export async function uploadProfileMedia(
  kind: MediaKind,
  blob: Blob,
): Promise<
  ApiResult<{
    readonly asset: {
      readonly id: string;
      readonly kind: MediaKind;
      readonly width: number;
      readonly height: number;
      readonly bytesSize: number;
      readonly url: string;
    };
  }>
> {
  try {
    const form = new FormData();
    form.append('kind', kind);
    form.append('file', blob, `${kind}.webp`);
    const res = await fetch('/api/v1/media', {
      method: 'POST',
      credentials: 'same-origin',
      body: form,
    });
    return parseApiResponse(res);
  } catch {
    return { ok: false, status: 0, error: 'Falha de rede ao enviar imagem.' };
  }
}

export async function submitModerationReport(input: {
  readonly publicId: string;
  readonly reason: ModerationReason;
  readonly details: string;
}): Promise<ApiResult<{ readonly ok: true; readonly message: string }>> {
  try {
    const res = await fetch('/api/v1/reports', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    });
    return parseApiResponse(res);
  } catch {
    return { ok: false, status: 0, error: 'Falha de rede ao enviar denúncia.' };
  }
}
