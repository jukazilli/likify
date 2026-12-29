import { describe, expect, it } from 'vitest';
import worker from '../../worker/index';
import { SESSION_COOKIE_NAME } from '../../worker/auth';
import { InMemoryLinksStore } from '../helpers/inMemoryLinksStore';
import { InMemoryProfilesStore, InMemoryR2Bucket } from '../helpers/inMemoryProfilesStore';

const ORIGIN = 'https://likify.satortenet.com';
const USER_A = '11111111-1111-4111-8111-111111111111';
const USER_B = '22222222-2222-4222-8222-222222222222';
const TOKEN_A = 'a'.repeat(40);
const TOKEN_B = 'b'.repeat(40);

function makeWebpFile(withExif = true): Uint8Array<ArrayBuffer> {
  const vp8x = new Uint8Array(18);
  vp8x.set([
    0x56,
    0x50,
    0x38,
    0x58,
    10,
    0,
    0,
    0,
    withExif ? 0x08 : 0,
    0,
    0,
    0,
    127,
    0,
    0,
    127,
    0,
    0,
  ]);
  const vp8 = new Uint8Array(16);
  vp8.set([0x56, 0x50, 0x38, 0x20, 8, 0, 0, 0, 1, 2, 3, 4, 5, 6, 7, 8]);
  const exif = withExif
    ? new Uint8Array([0x45, 0x58, 0x49, 0x46, 4, 0, 0, 0, 0x47, 0x50, 0x53, 0x21]) // 'GPS!'
    : new Uint8Array(0);
  const bodySize = 4 + vp8x.length + vp8.length + exif.length;
  const out = new Uint8Array(8 + bodySize);
  out.set([0x52, 0x49, 0x46, 0x46], 0);
  out[4] = bodySize & 0xff;
  out[5] = (bodySize >>> 8) & 0xff;
  out.set([0x57, 0x45, 0x42, 0x50], 8);
  out.set(vp8x, 12);
  out.set(vp8, 12 + vp8x.length);
  if (withExif) out.set(exif, 12 + vp8x.length + vp8.length);
  return out;
}

function makeEnv() {
  const store = new InMemoryLinksStore();
  const profilesStore = new InMemoryProfilesStore();
  const bucket = new InMemoryR2Bucket();
  const env = {
    ASSETS: { fetch: async () => new Response('ok', { status: 200 }) },
    MEDIA_BUCKET: bucket,
    __store: store,
    __profilesStore: profilesStore,
    ACCOUNT_SERVICE: {
      fetch: async (_url: string | URL | Request, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body)) as { token?: string };
        if (body.token === TOKEN_A) {
          return new Response(
            JSON.stringify({
              authenticated: true,
              hasActiveEntitlement: false,
              user: { id: USER_A, email: 'a@exemplo.com', emailVerified: true, displayName: 'A' },
            }),
          );
        }
        if (body.token === TOKEN_B) {
          return new Response(
            JSON.stringify({
              authenticated: true,
              hasActiveEntitlement: false,
              user: { id: USER_B, email: 'b@exemplo.com', emailVerified: true, displayName: 'B' },
            }),
          );
        }
        return new Response(JSON.stringify({ authenticated: false, user: null }));
      },
    },
  };
  return { env, store, profilesStore, bucket };
}

describe('Profiles, vCard, Media R2, Dynamic QR -> Card, and Moderation API', () => {
  it('handles full profile lifecycle, R2 EXIF stripping/purge, vCard, QR redirect and isolation', async () => {
    const { env, bucket } = makeEnv();

    // 1. Upload avatar WebP with EXIF chunk as User A
    const fd = new FormData();
    fd.append('kind', 'avatar');
    fd.append('file', new File([makeWebpFile(true)], 'avatar.webp', { type: 'image/webp' }));

    const unauthUpload = await worker.fetch(
      new Request(`${ORIGIN}/api/v1/media`, {
        method: 'POST',
        headers: { Origin: ORIGIN },
        body: fd,
      }),
      env,
    );
    expect(unauthUpload.status).toBe(401);

    const fd2 = new FormData();
    fd2.append('kind', 'avatar');
    fd2.append('file', new File([makeWebpFile(true)], 'avatar.webp', { type: 'image/webp' }));
    const uploadRes = await worker.fetch(
      new Request(`${ORIGIN}/api/v1/media`, {
        method: 'POST',
        headers: { Origin: ORIGIN, Cookie: `${SESSION_COOKIE_NAME}=${TOKEN_A}` },
        body: fd2,
      }),
      env,
    );
    expect(uploadRes.status).toBe(201);
    const { asset } = (await uploadRes.json()) as { asset: { id: string; url: string } };

    // Verify served media has no EXIF payload
    const serveRes = await worker.fetch(new Request(`${ORIGIN}/m/${asset.id}`), env);
    expect(serveRes.status).toBe(200);
    expect(serveRes.headers.get('Content-Type')).toBe('image/webp');
    const servedText = new TextDecoder('latin1').decode(await serveRes.arrayBuffer());
    expect(servedText).not.toContain('GPS!');

    // 2. Reject SVG disguised as WebP
    const fdSvg = new FormData();
    fdSvg.append('kind', 'avatar');
    fdSvg.append(
      'file',
      new File(['<svg onload="alert(1)"></svg>'], 'evil.webp', { type: 'image/webp' }),
    );
    const svgRes = await worker.fetch(
      new Request(`${ORIGIN}/api/v1/media`, {
        method: 'POST',
        headers: { Origin: ORIGIN, Cookie: `${SESSION_COOKIE_NAME}=${TOKEN_A}` },
        body: fdSvg,
      }),
      env,
    );
    expect(svgRes.status).toBe(422);

    // 3. Create digital card as User A (with XSS attempt in bio description)
    const createCardRes = await worker.fetch(
      new Request(`${ORIGIN}/api/v1/profiles`, {
        method: 'POST',
        headers: {
          Origin: ORIGIN,
          'Content-Type': 'application/json',
          Cookie: `${SESSION_COOKIE_NAME}=${TOKEN_A}`,
        },
        body: JSON.stringify({
          kind: 'card',
          data: {
            name: 'Marina Costa',
            job: 'Arquiteta',
            company: 'Studio Norte',
            desc: 'Projetos <script>alert(1)</script>',
            phone: '5547999991234',
            layout: 'card3d',
            coverPreset: 'mesh-violet',
            photoAssetId: asset.id,
            links: [{ label: 'Portfólio', url: 'https://example.com/portfolio' }],
            fields: [{ label: 'Horário', type: 'text', value: 'Seg a Sex' }],
          },
        }),
      }),
      env,
    );
    expect(createCardRes.status).toBe(201);
    const { profile } = (await createCardRes.json()) as {
      profile: { id: string; publicId: string; version: number };
    };

    // Quota 1/1 enforced for cards
    const secondCard = await worker.fetch(
      new Request(`${ORIGIN}/api/v1/profiles`, {
        method: 'POST',
        headers: {
          Origin: ORIGIN,
          'Content-Type': 'application/json',
          Cookie: `${SESSION_COOKIE_NAME}=${TOKEN_A}`,
        },
        body: JSON.stringify({ kind: 'card', data: { name: 'Outro' } }),
      }),
      env,
    );
    expect(secondCard.status).toBe(409);

    // Account B cannot access or delete A's card
    expect(
      (
        await worker.fetch(
          new Request(`${ORIGIN}/api/v1/profiles/${profile.id}`, {
            headers: { Cookie: `${SESSION_COOKIE_NAME}=${TOKEN_B}` },
          }),
          env,
        )
      ).status,
    ).toBe(404);
    expect(
      (
        await worker.fetch(
          new Request(`${ORIGIN}/api/v1/profiles/${profile.id}`, {
            method: 'DELETE',
            headers: { Origin: ORIGIN, Cookie: `${SESSION_COOKIE_NAME}=${TOKEN_B}` },
          }),
          env,
        )
      ).status,
    ).toBe(404);

    // 4. Public card page renders escaped HTML with noindex/no-store + working .vcf
    const publicCardRes = await worker.fetch(new Request(`${ORIGIN}/c/${profile.publicId}`), env);
    expect(publicCardRes.status).toBe(200);
    expect(publicCardRes.headers.get('X-Robots-Tag')).toBe('noindex, nofollow');
    expect(publicCardRes.headers.get('Cache-Control')).toContain('no-store');
    const cardHtml = await publicCardRes.text();
    expect(cardHtml).toContain('Marina Costa');
    expect(cardHtml).not.toContain('<script>alert(1)</script>');
    expect(cardHtml).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(cardHtml).toContain('data-flip-card');
    expect(cardHtml).toContain('data-save-wallet');
    expect(cardHtml).toContain('/assets/card-viewer.js');
    expect(cardHtml).toContain('data:image/svg+xml;charset=utf-8,');
    expect(profile.publicId).toMatch(/^[A-Za-z0-9]{8}$/);

    // Google Wallet endpoint reports honest 501 when secrets are absent
    const gwRes = await worker.fetch(
      new Request(`${ORIGIN}/api/v1/wallet/google/${profile.publicId}`),
      env,
    );
    expect(gwRes.status).toBe(501);
    const gwJson = (await gwRes.json()) as { configured: boolean };
    expect(gwJson.configured).toBe(false);

    const vcfRes = await worker.fetch(new Request(`${ORIGIN}/c/${profile.publicId}.vcf`), env);
    expect(vcfRes.status).toBe(200);
    expect(vcfRes.headers.get('Content-Type')).toContain('text/vcard');
    const vcfText = await vcfRes.text();
    expect(vcfText).toContain('FN:Marina Costa');
    expect(vcfText).toContain('TEL;TYPE=CELL:+5547999991234');

    // 5. Dynamic QR referencing User A's card resolves to /c/:publicId
    const qrRes = await worker.fetch(
      new Request(`${ORIGIN}/api/v1/links`, {
        method: 'POST',
        headers: {
          Origin: ORIGIN,
          'Content-Type': 'application/json',
          Cookie: `${SESSION_COOKIE_NAME}=${TOKEN_A}`,
        },
        body: JSON.stringify({
          name: 'QR Cartão',
          destination: { type: 'card', profileId: profile.id },
        }),
      }),
      env,
    );
    const { link } = (await qrRes.json()) as { link: { publicId: string } };
    const resolveCardRes = await worker.fetch(new Request(`${ORIGIN}/q/${link.publicId}`), env);
    expect(resolveCardRes.status).toBe(302);
    expect(resolveCardRes.headers.get('Location')).toBe(`${ORIGIN}/c/${profile.publicId}`);

    // Cross-owner QR pointing to A's card MUST NOT resolve to A's card
    const qrBRes = await worker.fetch(
      new Request(`${ORIGIN}/api/v1/links`, {
        method: 'POST',
        headers: {
          Origin: ORIGIN,
          'Content-Type': 'application/json',
          Cookie: `${SESSION_COOKIE_NAME}=${TOKEN_B}`,
        },
        body: JSON.stringify({
          name: 'Ataque B',
          destination: { type: 'card', profileId: profile.id },
        }),
      }),
      env,
    );
    const { link: linkB } = (await qrBRes.json()) as { link: { publicId: string } };
    const resolveB = await worker.fetch(new Request(`${ORIGIN}/q/${linkB.publicId}`), env);
    expect(resolveB.status).toBe(423);

    // 6. Delete card -> tombstone 410 AND R2 media purged (410)
    expect(bucket.objects.size).toBe(1);
    const delRes = await worker.fetch(
      new Request(`${ORIGIN}/api/v1/profiles/${profile.id}`, {
        method: 'DELETE',
        headers: { Origin: ORIGIN, Cookie: `${SESSION_COOKIE_NAME}=${TOKEN_A}` },
      }),
      env,
    );
    expect(delRes.status).toBe(200);
    expect(bucket.objects.size).toBe(0);
    expect((await worker.fetch(new Request(`${ORIGIN}/c/${profile.publicId}`), env)).status).toBe(
      410,
    );
    expect((await worker.fetch(new Request(`${ORIGIN}/m/${asset.id}`), env)).status).toBe(410);
  });

  it('allows public abuse reports and enforces rate limiting (429)', async () => {
    const { env } = makeEnv();
    for (let i = 0; i < 5; i += 1) {
      const res = await worker.fetch(
        new Request(`${ORIGIN}/api/v1/reports`, {
          method: 'POST',
          headers: {
            Origin: ORIGIN,
            'Content-Type': 'application/json',
            'CF-Connecting-IP': '198.51.100.10',
          },
          body: JSON.stringify({
            publicId: 'AbCdEfGhIjKlMnOpQrStUv',
            reason: 'phishing',
            details: 'Link suspeito',
          }),
        }),
        env,
      );
      expect(res.status).toBe(201);
    }

    const sixth = await worker.fetch(
      new Request(`${ORIGIN}/api/v1/reports`, {
        method: 'POST',
        headers: {
          Origin: ORIGIN,
          'Content-Type': 'application/json',
          'CF-Connecting-IP': '198.51.100.10',
        },
        body: JSON.stringify({
          publicId: 'AbCdEfGhIjKlMnOpQrStUv',
          reason: 'spam',
        }),
      }),
      env,
    );
    expect(sixth.status).toBe(429);
  });
});
