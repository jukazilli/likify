import { isValidPublicId } from '../src/domain/links';
import {
  buildCustomFieldHref,
  generateProfileVCard,
  type ProfileData,
  type ProfileKind,
} from '../src/domain/profiles';
import { validateExternalUrl } from '../src/domain/qr';
import type { ProfilesStore } from './profilesStore';

const PROFILE_HEADERS: Readonly<Record<string, string>> = {
  'Cache-Control': 'no-store, no-cache, must-revalidate',
  Pragma: 'no-cache',
  'X-Robots-Tag': 'noindex, nofollow',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Content-Security-Policy':
    "default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; base-uri 'none'; frame-ancestors 'none'",
};

function esc(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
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
      return 'body{background:#171b2f;color:#fff}.card{background:#202337;border-color:#34374d}.job{color:#d3ceff}.desc{color:#d4d5e4}.btn{background:#f1efff;color:#272144}.btn.sec{background:#33364b;color:#fff;border-color:#44465c}.fields{background:#303347;border-color:#42445a}.fields small{color:#c4c3d3}.fields strong,.fields a{color:#e6e2ff}.fields>div{border-color:#43465b}.foot{color:#b8b9cc}';
    case 'mint':
      return 'body{background:#e3f6ed;color:#171b2f}.card{background:#f1fbf5;border-color:#cbead9}.cover{background-color:#8bceac}.btn{background:#146c52;color:#fff}.btn.sec{background:#fff;color:#146c52;border-color:#b8e1cc}';
    case 'violet':
      return 'body{background:#efecff;color:#171b2f}.card{background:#f7f5ff;border-color:#dad5fb}';
    default:
      return 'body{background:#f8f8fc;color:#171b2f}';
  }
}

export async function handlePublicProfile(
  request: Request,
  kind: ProfileKind,
  rawId: string,
  store: ProfilesStore,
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

  const avatarHtml = profile.photoAssetId
    ? `<img src="/m/${esc(profile.photoAssetId)}" alt="Foto de ${esc(profile.name)}">`
    : esc(profile.name.slice(0, 1).toUpperCase());

  const coverStyle =
    profile.layout !== 'minimal' && profile.coverAssetId
      ? ` style="background-image:url('/m/${esc(profile.coverAssetId)}')"`
      : '';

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

  const jobCompany = [profile.job, profile.company].filter(Boolean).join(' · ');

  const html = `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow">
<title>${esc(profile.name)} | Likify</title>
<style>
  *{box-sizing:border-box}
  body{margin:0;min-height:100vh;padding:20px 16px 36px;display:flex;justify-content:center;align-items:flex-start;font-family:system-ui,-apple-system,sans-serif;line-height:1.5}
  .card{width:100%;max-width:420px;background:#fff;border:1px solid #e7e7f0;border-radius:28px;overflow:hidden;text-align:center;box-shadow:0 16px 40px rgba(23,27,47,.08)}
  .cover{height:${profile.layout === 'minimal' ? '44px;background:none' : '136px;background:linear-gradient(135deg,#e3e0ff,#bbb4fa 50%,#d6f6e8);background-size:cover;background-position:center'}}
  .body{padding:0 22px 24px}
  .avatar{width:84px;height:84px;border-radius:50%;margin:${profile.layout === 'minimal' ? '0 auto 12px' : '-42px auto 12px'};border:4px solid #fff;background:#4f46e5;color:#fff;display:grid;place-items:center;font-size:30px;font-weight:700;overflow:hidden;box-shadow:0 6px 18px rgba(43,36,80,.2)}
  .avatar img{width:100%;height:100%;object-fit:cover}
  h1{margin:0;font-size:23px;line-height:1.25;overflow-wrap:anywhere}
  .job{margin:4px 0 0;font-size:13px;font-weight:600;color:#4f46e5}
  .desc{margin:10px auto 18px;font-size:14px;color:#5a5d70;max-width:320px;white-space:pre-line}
  .actions{display:grid;gap:9px}
  .btn{display:flex;align-items:center;justify-content:center;min-height:46px;padding:12px 16px;border-radius:12px;background:#4f46e5;color:#fff;text-decoration:none;font-weight:600;font-size:14px}
  .btn.sec{background:#fff;color:#171b2f;border:1px solid #d5d6e4}
  .fields{margin-top:18px;text-align:left;background:#f8f8fc;border:1px solid #e7e7f0;border-radius:14px;padding:4px 14px}
  .fields>div{padding:11px 0;border-bottom:1px solid #e7e7f0}
  .fields>div:last-child{border-bottom:0}
  .fields small{display:block;font-size:11px;color:#65677a}
  .fields strong,.fields a{display:block;font-size:13px;overflow-wrap:anywhere;font-weight:500}
  .fields a{color:#4f46e5}
  .foot{margin-top:22px;font-size:12px;color:#65677a;display:flex;justify-content:center;gap:12px}
  .foot a{color:inherit}
  ${themeStyles(profile.theme)}
</style>
</head>
<body>
  <main class="card">
    <div class="cover"${coverStyle}></div>
    <div class="body">
      <div class="avatar">${avatarHtml}</div>
      <h1>${esc(profile.name)}</h1>
      ${jobCompany ? `<p class="job">${esc(jobCompany)}</p>` : ''}
      ${profile.desc ? `<p class="desc">${esc(profile.desc)}</p>` : ''}
      <div class="actions">${buttons.join('')}</div>
      ${fieldsHtml}
      <footer class="foot">
        <span>likify.</span>
        <a href="/denunciar?id=${esc(publicId)}">Denunciar</a>
      </footer>
    </div>
  </main>
</body>
</html>`;

  return new Response(method === 'HEAD' ? null : html, {
    status: 200,
    headers: { 'Content-Type': 'text/html; charset=utf-8', ...PROFILE_HEADERS },
  });
}
