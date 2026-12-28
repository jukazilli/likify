import { isUuid } from '../src/domain/links';
import {
  MEDIA_LIMITS,
  stripWebpMetadata,
  validateDerivedWebpForKind,
  type MediaKind,
} from '../src/domain/media';
import { buildMediaUrl } from '../src/domain/profiles';
import { assertSameOrigin, verifySession, type AuthEnv } from './auth';
import type { ProfilesStore } from './profilesStore';

export interface R2ObjectLike {
  readonly body: ReadableStream | ArrayBuffer | Uint8Array;
  arrayBuffer(): Promise<ArrayBuffer>;
}

export interface R2BucketLike {
  put(
    key: string,
    value: Uint8Array | ArrayBuffer | ReadableStream,
    options?: { httpMetadata?: { contentType?: string } },
  ): Promise<unknown>;
  get(key: string): Promise<R2ObjectLike | null>;
  delete(key: string): Promise<void>;
}

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = await crypto.subtle.digest('SHA-256', copy.buffer);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

export async function handleMediaUpload(
  request: Request,
  url: URL,
  env: AuthEnv,
  store: ProfilesStore,
  bucket: R2BucketLike | undefined,
  json: (payload: unknown, status?: number) => Response,
): Promise<Response> {
  const csrfErr = assertSameOrigin(request, url, json);
  if (csrfErr) return csrfErr;

  const user = await verifySession(request, env);
  if (!user) {
    return json({ error: 'Autenticação necessária para enviar imagens.' }, 401);
  }
  if (!bucket) {
    return json({ error: 'Armazenamento de imagens não está disponível neste ambiente.' }, 503);
  }

  const contentType = request.headers.get('Content-Type') ?? '';
  if (!contentType.includes('multipart/form-data')) {
    return json({ error: 'Envie a imagem usando multipart/form-data.' }, 400);
  }

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return json({ error: 'Formulário de upload inválido.' }, 400);
  }

  const rawKind = String(formData.get('kind') ?? '');
  const kind: MediaKind | null = rawKind === 'avatar' || rawKind === 'cover' ? rawKind : null;
  if (!kind) {
    return json({ error: 'Tipo de mídia inválido (avatar ou cover).' }, 422);
  }

  const file = formData.get('file');
  if (file === null || typeof file === 'string') {
    return json({ error: 'Selecione um arquivo de imagem.' }, 422);
  }
  const blobFile = file as unknown as Blob;
  if (blobFile.size === 0 || blobFile.size > MEDIA_LIMITS.MAX_DERIVED_BYTES) {
    return json({ error: 'A imagem otimizada deve ter no máximo 180 KiB.' }, 413);
  }

  const rawBytes = new Uint8Array(await blobFile.arrayBuffer());
  const check = validateDerivedWebpForKind(rawBytes, kind);
  if (!check.ok) {
    return json({ error: check.error }, 422);
  }

  let sanitizedBytes: Uint8Array;
  try {
    sanitizedBytes = stripWebpMetadata(rawBytes);
  } catch {
    return json({ error: 'Arquivo WebP corrompido ou malformado.' }, 422);
  }

  const assetId = crypto.randomUUID();
  const r2Key = `likify/${kind}/${assetId}.webp`;
  const sha256 = await sha256Hex(sanitizedBytes);

  await bucket.put(r2Key, sanitizedBytes, {
    httpMetadata: { contentType: 'image/webp' },
  });

  const saved = await store.createMediaAsset({
    id: assetId,
    ownerUserId: user.id,
    r2Key,
    kind,
    mimeType: 'image/webp',
    bytesSize: sanitizedBytes.byteLength,
    width: check.width,
    height: check.height,
    sha256,
  });
  if (!saved.ok) {
    await bucket.delete(r2Key).catch(() => {});
    return json({ error: saved.message }, 503);
  }

  return json(
    {
      asset: {
        id: assetId,
        kind,
        width: check.width,
        height: check.height,
        bytesSize: sanitizedBytes.byteLength,
        url: buildMediaUrl(url.origin, assetId),
      },
    },
    201,
  );
}

export async function handleMediaServe(
  assetId: string,
  store: ProfilesStore,
  bucket: R2BucketLike | undefined,
): Promise<Response> {
  const noStoreHeaders: Readonly<Record<string, string>> = {
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'X-Robots-Tag': 'noindex, nofollow',
    'Content-Security-Policy': "default-src 'none'",
  };

  if (!isUuid(assetId) || !bucket) {
    return new Response(null, { status: 404, headers: noStoreHeaders });
  }

  const res = await store.getMediaAssetForServe(assetId);
  if (!res.ok) {
    return new Response(null, {
      status: res.code === 'not_found' ? 404 : 503,
      headers: noStoreHeaders,
    });
  }
  if (res.data.status !== 'active') {
    return new Response(null, { status: 410, headers: noStoreHeaders });
  }

  const obj = await bucket.get(res.data.r2Key);
  if (!obj) {
    return new Response(null, { status: 404, headers: noStoreHeaders });
  }

  const data = await obj.arrayBuffer();
  return new Response(data, {
    status: 200,
    headers: {
      'Content-Type': 'image/webp',
      'Cache-Control': 'public, max-age=300, must-revalidate',
      ETag: `"${res.data.sha256}"`,
      'X-Content-Type-Options': 'nosniff',
      'X-Robots-Tag': 'noindex, nofollow',
      'Content-Security-Policy': "default-src 'none'",
    },
  });
}
