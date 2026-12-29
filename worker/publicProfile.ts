import { isValidPublicId } from '../src/domain/links';
import {
  buildCustomFieldHref,
  generateProfileVCard,
  getCoverPreset,
  type ProfileData,
  type ProfileKind,
} from '../src/domain/profiles';
import { generateQrSvg, validateExternalUrl } from '../src/domain/qr';
import type { ProfilesStore } from './profilesStore';

export interface PublicProfileOptions {
  readonly googleWalletEnabled?: boolean;
}

const PROFILE_HEADERS: Readonly<Record<string, string>> = {
  'Cache-Control': 'no-store, no-cache, must-revalidate',
  Pragma: 'no-cache',
  'X-Robots-Tag': 'noindex, nofollow',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Content-Security-Policy':
    "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; img-src 'self' data:; base-uri 'none'; frame-ancestors 'none'",
};

function esc(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function svgToDataUri(svg: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

function statusPage(title: string, message: string, status: number, method: string): Response {
  const html = `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow">
<title>${esc(title)} | Likify</title>
<style>
  *{box-sizing:border-box}
  body{margin:0;min-height:100vh;display:grid;place-items:center;padding:24px;font-family:system-ui,-apple-system,sans-serif;background:#f8f8fc;color:#171b2f;text-align:center}
  .card{max-width:460px;width:100%;background:#fff;border:1px solid #e7e7f0;border-radius:20px;padding:30px}
  h1{margin:0 0 10px;font-size:22px}
  p{margin:0;color:#5a5d70;font-size:15px}
</style>
</head>
<body><main class="card"><h1>${esc(title)}</h1><p>${esc(message)}</p></main></body>
</html>`;
  return new Response(method === 'HEAD' ? null : html, {
    status,
    headers: { 'Content-Type': 'text/html; charset=utf-8', ...PROFILE_HEADERS },
  });
}

function themeStyles(theme: ProfileData['theme']): string {
  switch (theme) {
    case 'dark':
      return 'body{background:#171b2f;color:#fff}.card,.face-back{background:#202337;border-color:#34374d;color:#fff}.job{color:#d3ceff}.desc{color:#d4d5e4}.btn{background:#f1efff;color:#272144}.btn.sec{background:#33364b;color:#fff;border-color:#44465c}.fields{background:#303347;border-color:#42445a}.fields small{color:#c4c3d3}.fields strong,.fields a{color:#e6e2ff}.fields>div{border-color:#43465b}.foot{color:#b8b9cc}.qr-pill{background:#2c3048;border-color:#42465b;color:#fff}';
    case 'mint':
      return 'body{background:#e3f6ed;color:#171b2f}.card,.face-back{background:#f1fbf5;border-color:#cbead9;color:#171b2f}.cover{background-color:#8bceac}.btn{background:#146c52;color:#fff}.btn.sec{background:#fff;color:#146c52;border-color:#b8e1cc}.qr-pill{background:#fff;border-color:#b8e1cc;color:#146c52}';
    case 'violet':
      return 'body{background:#efecff;color:#171b2f}.card,.face-back{background:#f7f5ff;border-color:#dad5fb;color:#171b2f}';
    default:
      return 'body{background:#f8f8fc;color:#171b2f}';
  }
}

function resolveCoverStyle(profile: ProfileData): string {
  if (profile.layout === 'minimal') return '';
  if (profile.coverAssetId) {
    return ` style="background-image:url('/m/${esc(profile.coverAssetId)}');background-size:cover;background-position:center"`;
  }
  const preset = getCoverPreset(profile.coverPreset);
  if (preset) {
    return ` style="background:${esc(preset.cssBackground)};background-size:cover;background-position:center"`;
  }
  return '';
}

export async function handlePublicProfile(
  request: Request,
  kind: ProfileKind,
  rawId: string,
  store: ProfilesStore,
  options: PublicProfileOptions = {},
): Promise<Response> {
  const method = request.method.toUpperCase();
  if (method !== 'GET' && method !== 'HEAD') {
    return new Response(null, { status: 405, headers: PROFILE_HEADERS });
  }

  const isVCardRequest = kind === 'card' && rawId.endsWith('.vcf');
  const publicId = isVCardRequest ? rawId.slice(0, -4) : rawId;

  if (!isValidPublicId(publicId)) {
    return statusPage('Não encontrado', 'O endereço informado não é válido.', 404, method);
  }

  const res = await store.resolvePublicProfile(kind, publicId);
  if (!res.ok) {
    return res.code === 'not_found'
      ? statusPage('Não encontrado', 'Este perfil não existe.', 404, method)
      : statusPage('Indisponível', 'Tente novamente em instantes.', 503, method);
  }

  if (res.data.status === 'tombstone') {
    return statusPage(
      'Removido',
      'Este perfil foi excluído pelo proprietário e o endereço não será reutilizado.',
      410,
      method,
    );
  }
  if (res.data.status === 'paused' || res.data.status === 'suspended' || !res.data.data) {
    return statusPage(
      'Temporariamente indisponível',
      'Este perfil não está disponível no momento.',
      423,
      method,
    );
  }

  const profile = res.data.data;

  if (isVCardRequest) {
    const vcf = generateProfileVCard(profile);
    return new Response(method === 'HEAD' ? null : vcf, {
      status: 200,
      headers: {
        ...PROFILE_HEADERS,
        'Content-Type': 'text/vcard; charset=utf-8',
        'Content-Disposition': 'attachment; filename="contato.vcf"',
      },
    });
  }

  const reqUrl = new URL(request.url);
  const pathPrefix = kind === 'card' ? '/c' : '/p';
  const canonicalUrl = `${reqUrl.origin}${pathPrefix}/${publicId}`;
  const shortDisplay = canonicalUrl.replace(/^https?:\/\//i, '');
  const qrSvg = await generateQrSvg(canonicalUrl, {
    color: '#141b2d',
    ecLevel: 'M',
    ariaLabel: `QR Code para abrir ${profile.name}`,
  });
  const qrDataUri = svgToDataUri(qrSvg);

  const avatarHtml = profile.photoAssetId
    ? `<img src="/m/${esc(profile.photoAssetId)}" alt="Foto de ${esc(profile.name)}">`
    : esc(profile.name.slice(0, 1).toUpperCase());

  const coverStyle = resolveCoverStyle(profile);
  const jobCompany = [profile.job, profile.company].filter(Boolean).join(' · ');

  const buttons: string[] = [];
  if (kind === 'card') {
    if (profile.phone) {
      const digits = profile.phone.replace(/\D/g, '');
      buttons.push(
        `<a class="btn" href="https://wa.me/${esc(digits)}" target="_blank" rel="noopener noreferrer">WhatsApp</a>`,
      );
    }
    buttons.push(
      `<a class="btn${profile.phone ? ' sec' : ''}" href="/c/${esc(publicId)}.vcf">Salvar contato</a>`,
    );
    buttons.push(
      `<button type="button" class="btn sec" data-save-wallet data-public-id="${esc(publicId)}" data-name="${esc(profile.name)}" data-job="${esc(profile.job)}" data-company="${esc(profile.company)}" data-phone="${esc(profile.phone)}" data-email="${esc(profile.email)}" data-theme="${esc(profile.theme)}" data-layout="${esc(profile.layout)}" data-cover-preset="${esc(profile.coverPreset ?? '')}" data-url="${esc(canonicalUrl)}">Salvar na minha carteira</button>`,
    );
    if (options.googleWalletEnabled) {
      buttons.push(
        `<a class="btn sec" href="/api/v1/wallet/google/${esc(publicId)}">Adicionar à Google Wallet</a>`,
      );
    }
    if (profile.email) {
      buttons.push(`<a class="btn sec" href="mailto:${esc(profile.email)}">E-mail</a>`);
    }
    if (profile.site) {
      const check = validateExternalUrl(profile.site);
      if (check.ok) {
        buttons.push(
          `<a class="btn sec" href="${esc(check.normalizedUrl)}" target="_blank" rel="noopener noreferrer">Site</a>`,
        );
      }
    }
  }
  for (const link of profile.links) {
    const check = validateExternalUrl(link.url);
    if (!check.ok) continue;
    buttons.push(
      `<a class="btn sec" href="${esc(check.normalizedUrl)}" target="_blank" rel="noopener noreferrer">${esc(link.label)}</a>`,
    );
  }

  const fieldsHtml =
    profile.fields.length > 0
      ? `<div class="fields">${profile.fields
          .map((f) => {
            const href = buildCustomFieldHref(f);
            const valHtml = href
              ? `<a href="${esc(href)}" target="_blank" rel="noopener noreferrer">${esc(f.value)}</a>`
              : `<strong>${esc(f.value)}</strong>`;
            return `<div><small>${esc(f.label)}</small>${valHtml}</div>`;
          })
          .join('')}</div>`
      : '';

  const isCard3d = kind === 'card' && profile.layout === 'card3d';

  const qrPillButton = `<button type="button" class="qr-pill" data-open-qr aria-label="Mostrar QR Code para compartilhar">
    <img src="${qrDataUri}" alt="Mini QR Code do cartão" width="44" height="44">
    <span><strong>Compartilhar QR</strong><small>${esc(shortDisplay)}</small></span>
  </button>`;

  const heroSection = isCard3d
    ? `<section class="scene3d" aria-label="Cartão de visita 3D interativo">
        <div class="flipper" id="card-flipper">
          <div class="card face face-front">
            <div class="cover"${coverStyle}><span class="sheen" aria-hidden="true"></span></div>
            <div class="body">
              <div class="avatar">${avatarHtml}</div>
              <h1>${esc(profile.name)}</h1>
              ${jobCompany ? `<p class="job">${esc(jobCompany)}</p>` : ''}
              ${profile.desc ? `<p class="desc">${esc(profile.desc)}</p>` : ''}
              <button type="button" class="qr-pill" data-flip-card aria-pressed="false" aria-label="Virar cartão para mostrar QR Code">
                <img src="${qrDataUri}" alt="Mini QR Code do cartão" width="44" height="44">
                <span><strong>Mostrar QR (virar)</strong><small>${esc(shortDisplay)}</small></span>
              </button>
            </div>
          </div>
          <div class="face face-back">
            <span class="back-brand">likify.</span>
            <p class="back-title">${esc(profile.name)}</p>
            <div class="qr-large"><img src="${qrDataUri}" alt="QR Code de ${esc(profile.name)}" width="210" height="210"></div>
            <p class="short-url">${esc(shortDisplay)}</p>
            <div class="back-actions">
              <button type="button" class="btn" data-copy-url="${esc(canonicalUrl)}">Copiar link curto</button>
              <a class="btn sec" href="/c/${esc(publicId)}.vcf">Salvar contato (.vcf)</a>
              <button type="button" class="btn sec" data-flip-card aria-pressed="true">Voltar ao cartão</button>
            </div>
          </div>
        </div>
      </section>
      <div class="card actions-panel">
        <div class="actions">${buttons.join('')}</div>
        ${fieldsHtml}
      </div>`
    : `<main class="card">
        <div class="cover"${coverStyle}></div>
        <div class="body">
          <div class="avatar">${avatarHtml}</div>
          <h1>${esc(profile.name)}</h1>
          ${jobCompany ? `<p class="job">${esc(jobCompany)}</p>` : ''}
          ${profile.desc ? `<p class="desc">${esc(profile.desc)}</p>` : ''}
          ${kind === 'card' ? qrPillButton : ''}
          <div class="actions">${buttons.join('')}</div>
          ${fieldsHtml}
        </div>
      </main>`;

  const html = `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow">
<meta name="theme-color" content="#4f46e5">
<link rel="manifest" href="/manifest.webmanifest">
<link rel="apple-touch-icon" href="/assets/icon-180.png">
<title>${esc(profile.name)} | Likify</title>
<style>
  *{box-sizing:border-box}
  body{margin:0;min-height:100vh;padding:20px 16px 40px;display:flex;flex-direction:column;align-items:center;font-family:system-ui,-apple-system,sans-serif;line-height:1.5}
  .stack{width:100%;max-width:420px;display:grid;gap:14px}
  .card{width:100%;background:#fff;border:1px solid #e7e7f0;border-radius:28px;overflow:hidden;text-align:center;box-shadow:0 16px 40px rgba(23,27,47,.1)}
  .cover{position:relative;height:${profile.layout === 'minimal' ? '44px;background:none' : '142px;background:linear-gradient(135deg,#e3e0ff,#bbb4fa 50%,#d6f6e8);background-size:cover;background-position:center'};overflow:hidden}
  .body{padding:0 22px 24px}
  .actions-panel{padding:20px 22px}
  .avatar{position:relative;z-index:2;width:86px;height:86px;border-radius:50%;margin:${profile.layout === 'minimal' ? '0 auto 12px' : '-43px auto 12px'};border:4px solid #fff;background:#4f46e5;color:#fff;display:grid;place-items:center;font-size:30px;font-weight:700;overflow:hidden;box-shadow:0 8px 22px rgba(43,36,80,.24)}
  .avatar img{width:100%;height:100%;object-fit:cover}
  h1{margin:0;font-size:23px;line-height:1.25;overflow-wrap:anywhere}
  .job{margin:4px 0 0;font-size:13px;font-weight:600;color:#4f46e5}
  .desc{margin:10px auto 16px;font-size:14px;color:#5a5d70;max-width:330px;white-space:pre-line}
  .actions{display:grid;gap:9px;margin-top:12px}
  .btn{display:flex;align-items:center;justify-content:center;width:100%;min-height:46px;padding:12px 16px;border-radius:12px;border:0;background:#4f46e5;color:#fff;text-decoration:none;font:inherit;font-weight:600;font-size:14px;cursor:pointer}
  .btn:active{transform:scale(.98)}
  .btn.sec{background:#fff;color:#171b2f;border:1px solid #d5d6e4}
  .qr-pill{display:flex;align-items:center;gap:12px;width:100%;margin:12px 0 4px;padding:10px 12px;border-radius:16px;border:1px solid #e7e7f0;background:#f8f8fc;color:#171b2f;text-align:left;font:inherit;cursor:pointer}
  .qr-pill:active{transform:scale(.98)}
  .qr-pill img{width:44px;height:44px;border-radius:8px;background:#fff;padding:2px;flex:none}
  .qr-pill span{display:grid;min-width:0}
  .qr-pill strong{font-size:13px;line-height:1.25}
  .qr-pill small{font-size:12px;opacity:.75;overflow-wrap:anywhere}
  .scene3d{perspective:1200px;width:100%}
  .flipper{--rx:0deg;--ry:0deg;--gx:50%;--gy:20%;display:grid;transform-style:preserve-3d;transition:transform .58s cubic-bezier(.22,.61,.36,1);transform:rotateX(var(--rx)) rotateY(var(--ry))}
  .flipper.is-flipped{transform:rotateY(180deg)}
  .face{grid-area:1/1;backface-visibility:hidden;-webkit-backface-visibility:hidden}
  .face-front{transform:rotateY(0deg)}
  .face-back{transform:rotateY(180deg);border:1px solid #e7e7f0;border-radius:28px;background:#fff;padding:24px 20px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;box-shadow:0 16px 40px rgba(23,27,47,.12)}
  .sheen{position:absolute;inset:0;pointer-events:none;background:radial-gradient(circle at var(--gx) var(--gy),rgba(255,255,255,.32),transparent 55%)}
  .back-brand{font-size:18px;font-weight:800;letter-spacing:-.04em;color:#4f46e5}
  .back-title{margin:0;font-weight:700;font-size:16px}
  .qr-large{background:#fff;padding:12px;border-radius:18px;border:1px solid #e7e7f0;display:inline-flex}
  .qr-large img{width:196px;height:196px;display:block}
  .short-url{margin:0;font-size:13px;font-weight:600;overflow-wrap:anywhere}
  .back-actions{width:100%;display:grid;gap:8px;margin-top:4px}
  .fields{margin-top:16px;text-align:left;background:#f8f8fc;border:1px solid #e7e7f0;border-radius:14px;padding:4px 14px}
  .fields>div{padding:11px 0;border-bottom:1px solid #e7e7f0}
  .fields>div:last-child{border-bottom:0}
  .fields small{display:block;font-size:11px;color:#65677a}
  .fields strong,.fields a{display:block;font-size:13px;overflow-wrap:anywhere;font-weight:500}
  .fields a{color:#4f46e5}
  .notice{margin:0;padding:12px 14px;border-radius:12px;background:#dff5e9;color:#137455;font-size:13px;text-align:center}
  .foot{margin-top:4px;font-size:12px;color:#65677a;display:flex;justify-content:center;gap:14px;flex-wrap:wrap}
  .foot a{color:inherit}
  dialog#qr-share-dialog{border:0;border-radius:24px;padding:24px;max-width:340px;width:calc(100% - 32px);text-align:center;box-shadow:0 24px 60px rgba(23,27,47,.3)}
  dialog#qr-share-dialog::backdrop{background:rgba(23,27,47,.6)}
  @media (prefers-reduced-motion:reduce){.flipper{transition:none;transform:none}.flipper.is-flipped{transform:none}.flipper.is-flipped .face-front{display:none}.flipper:not(.is-flipped) .face-back{display:none}}
  @media (hover:hover) and (pointer:fine){.btn:hover{filter:brightness(.95)}.qr-pill:hover{border-color:#4f46e5}}
  ${themeStyles(profile.theme)}
</style>
</head>
<body>
  <div class="stack">
    ${heroSection}
    <p id="card-notice" class="notice" role="status" aria-live="polite" hidden></p>
    <footer class="foot">
      <a href="/carteira">Minha Carteira</a>
      <a href="/instalar">Instalar app</a>
      <a href="/denunciar?id=${esc(publicId)}">Denunciar</a>
    </footer>
  </div>

  <dialog id="qr-share-dialog" aria-labelledby="qr-dialog-title">
    <h2 id="qr-dialog-title" style="margin:0 0 6px;font-size:18px;color:#171b2f">${esc(profile.name)}</h2>
    <p style="margin:0 0 12px;font-size:13px;color:#5a5d70">Aponte a câmera para abrir o cartão e salvar o contato.</p>
    <div class="qr-large"><img src="${qrDataUri}" alt="QR Code ampliado de ${esc(profile.name)}" width="210" height="210"></div>
    <p class="short-url" style="margin:10px 0 14px;color:#171b2f">${esc(shortDisplay)}</p>
    <div class="back-actions">
      <button type="button" class="btn" data-copy-url="${esc(canonicalUrl)}">Copiar link curto</button>
      <a class="btn sec" href="/c/${esc(publicId)}.vcf">Salvar contato (.vcf)</a>
      <button type="button" class="btn sec" data-close-qr>Fechar</button>
    </div>
  </dialog>

  <script src="/assets/card-viewer.js" defer></script>
</body>
</html>`;

  return new Response(method === 'HEAD' ? null : html, {
    status: 200,
    headers: { 'Content-Type': 'text/html; charset=utf-8', ...PROFILE_HEADERS },
  });
}
