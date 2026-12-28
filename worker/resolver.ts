import { isBotOrPrefetch, isValidPublicId } from '../src/domain/links';
import { buildProfileCanonicalUrl } from '../src/domain/profiles';
import { validateExternalUrl } from '../src/domain/qr';
import type { LinksStore } from './linksStore';
import type { ProfilesStore } from './profilesStore';

const RESOLVER_NO_CACHE_HEADERS: Readonly<Record<string, string>> = {
  'Cache-Control': 'no-store, no-cache, must-revalidate',
  Pragma: 'no-cache',
  'X-Robots-Tag': 'noindex, nofollow',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Content-Security-Policy':
    "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'",
};

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function renderMinimalPage(
  title: string,
  bodyHtml: string,
  status: number,
  method: string,
): Response {
  const html = `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow">
<title>${escapeHtml(title)} | Likify</title>
<style>
  *{box-sizing:border-box}
  body{margin:0;min-height:100vh;display:grid;place-items:center;padding:24px;font-family:system-ui,-apple-system,sans-serif;background:#f8f8fc;color:#171b2f;line-height:1.6}
  .card{width:100%;max-width:520px;background:#fff;border:1px solid #e7e7f0;border-radius:20px;padding:30px;box-shadow:0 12px 32px rgba(23,27,47,.06);text-align:center}
  h1{margin:0 0 12px;font-size:24px;line-height:1.25}
  p{margin:0 0 18px;color:#5a5d70;font-size:15px}
  .msg{background:#f6f7fc;border:1px solid #e7e7f0;border-radius:12px;padding:18px;text-align:left;white-space:pre-wrap;word-break:break-word;color:#171b2f;margin:16px 0}
  button,a.btn{display:inline-flex;align-items:center;justify-content:center;border:0;border-radius:11px;background:#4f46e5;color:#fff;padding:11px 18px;font:600 14px system-ui,sans-serif;text-decoration:none;cursor:pointer}
  .foot{margin-top:20px;font-size:12px;color:#7a7d90}
</style>
</head>
<body>
  <main class="card">
    ${bodyHtml}
    <div class="foot">Likify · endereço gerenciado sem anúncios</div>
  </main>
</body>
</html>`;

  return new Response(method === 'HEAD' ? null : html, {
    status,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      ...RESOLVER_NO_CACHE_HEADERS,
    },
  });
}

export interface ExecutionContextLike {
  waitUntil(promise: Promise<unknown>): void;
}

/**
 * Public resolver for GET/HEAD /q/:publicId.
 * Completely independent from SSO/ACCOUNT_SERVICE and ignores query parameters (?url=...).
 */
export async function handlePublicResolver(
  request: Request,
  publicId: string,
  store: LinksStore,
  ctx?: ExecutionContextLike,
  profilesStore?: ProfilesStore,
): Promise<Response> {
  const method = request.method.toUpperCase();
  if (method !== 'GET' && method !== 'HEAD') {
    return new Response(null, { status: 405, headers: RESOLVER_NO_CACHE_HEADERS });
  }

  if (!isValidPublicId(publicId)) {
    return renderMinimalPage(
      'Endereço não encontrado',
      '<h1>Endereço não encontrado</h1><p>Verifique se o QR Code ou link foi digitado corretamente.</p><a class="btn" href="/">Ir para o Likify</a>',
      404,
      method,
    );
  }

  const resolved = await store.resolvePublicId(publicId);
  if (!resolved.ok) {
    if (resolved.code === 'not_found') {
      return renderMinimalPage(
        'Endereço não encontrado',
        '<h1>Endereço não encontrado</h1><p>Verifique se o QR Code ou link foi digitado corretamente.</p><a class="btn" href="/">Ir para o Likify</a>',
        404,
        method,
      );
    }
    return renderMinimalPage(
      'Serviço temporariamente indisponível',
      '<h1>Indisponível no momento</h1><p>Não foi possível consultar este destino agora. Tente novamente em instantes.</p>',
      503,
      method,
    );
  }

  const item = resolved.data;
  if (item.status === 'tombstone') {
    return renderMinimalPage(
      'Link removido',
      '<h1>Este endereço foi removido</h1><p>O proprietário excluiu este QR Code ou link. Este endereço não será reutilizado por outra conta.</p>',
      410,
      method,
    );
  }

  if (item.status === 'paused' || item.status === 'suspended') {
    return renderMinimalPage(
      'Destino indisponível',
      '<h1>Destino temporariamente indisponível</h1><p>Este endereço não está ativo no momento.</p>',
      423,
      method,
    );
  }

  const destination = item.destination;
  if (!destination) {
    return renderMinimalPage(
      'Destino indisponível',
      '<h1>Destino temporariamente indisponível</h1><p>Este endereço não possui um conteúdo publicado válido.</p>',
      503,
      method,
    );
  }

  // Fire-and-forget aggregated metrics (never blocks or fails resolution)
  if (item.revisionId && !isBotOrPrefetch(method, request.headers)) {
    const metricDate = new Date().toISOString().slice(0, 10);
    const metricPromise = store
      .incrementDailyMetric(item.entityId, item.revisionId, item.ownerUserId, metricDate)
      .catch(() => {});
    if (ctx) {
      ctx.waitUntil(metricPromise);
    } else {
      void metricPromise;
    }
  }

  if (destination.type === 'url' || destination.type === 'whatsapp') {
    const targetCheck = validateExternalUrl(destination.url);
    if (!targetCheck.ok) {
      return renderMinimalPage(
        'Destino bloqueado',
        '<h1>Destino indisponível</h1><p>O destino configurado não passou pela verificação de segurança.</p>',
        423,
        method,
      );
    }
    return new Response(null, {
      status: 302,
      headers: {
        ...RESOLVER_NO_CACHE_HEADERS,
        Location: targetCheck.normalizedUrl,
      },
    });
  }

  if (destination.type === 'text') {
    const safeText = escapeHtml(destination.text);
    return renderMinimalPage(
      'Mensagem',
      `<h1>Mensagem</h1><div class="msg" id="msg">${safeText}</div><button type="button" onclick="navigator.clipboard&&navigator.clipboard.writeText(document.getElementById('msg').innerText).then(function(){this.textContent='Copiado'}.bind(this))">Copiar mensagem</button>`,
      200,
      method,
    );
  }

  // Card/Bio references validated against same owner and active status
  if ((destination.type === 'card' || destination.type === 'bio') && profilesStore) {
    const profileRes = await profilesStore.resolveOwnedActiveProfile(
      item.ownerUserId,
      destination.type,
      destination.profileId,
    );
    if (!profileRes.ok) {
      return renderMinimalPage(
        'Perfil indisponível',
        '<h1>Conteúdo temporariamente indisponível</h1><p>O cartão ou página vinculado a este QR Code não está ativo no momento.</p>',
        423,
        method,
      );
    }
    const origin = new URL(request.url).origin;
    const target = buildProfileCanonicalUrl(origin, profileRes.data.kind, profileRes.data.publicId);
    return new Response(null, {
      status: 302,
      headers: {
        ...RESOLVER_NO_CACHE_HEADERS,
        Location: target,
      },
    });
  }

  return renderMinimalPage(
    'Perfil indisponível',
    '<h1>Conteúdo temporariamente indisponível</h1><p>Este tipo de destino não está disponível no momento.</p>',
    423,
    method,
  );
}
