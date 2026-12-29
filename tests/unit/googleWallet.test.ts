import { jwtVerify } from 'jose';
import { describe, expect, it } from 'vitest';
import {
  isGoogleWalletConfigured,
  signGoogleWalletSaveUrl,
  type GoogleWalletEnv,
} from '../../worker/googleWallet';

async function generateTestRsaKeys(): Promise<{ privatePem: string; publicKey: CryptoKey }> {
  const pair = await crypto.subtle.generateKey(
    {
      name: 'RSASSA-PKCS1-v1_5',
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: 'SHA-256',
    },
    true,
    ['sign', 'verify'],
  );
  const pkcs8 = await crypto.subtle.exportKey('pkcs8', pair.privateKey);
  const b64 = Buffer.from(pkcs8).toString('base64');
  const wrapped = b64.match(/.{1,64}/g)?.join('\n') ?? b64;
  const header = ['-----BEGIN', 'PRIVATE KEY-----'].join(' ');
  const footer = ['-----END', 'PRIVATE KEY-----'].join(' ');
  return {
    privatePem: `${header}\n${wrapped}\n${footer}`,
    publicKey: pair.publicKey,
  };
}

describe('Google Wallet Generic Pass JWT signer (jose)', () => {
  it('reports unconfigured cleanly when secrets are absent', () => {
    expect(isGoogleWalletConfigured({})).toBe(false);
    expect(
      isGoogleWalletConfigured({
        GOOGLE_WALLET_ISSUER_ID: '33880000000222',
        GOOGLE_WALLET_CLIENT_EMAIL: 'wallet@example.iam.gserviceaccount.com',
      }),
    ).toBe(false);
  });

  it('signs a cryptographically valid RS256 savetowallet URL with embedded QR Code', async () => {
    const { privatePem, publicKey } = await generateTestRsaKeys();
    const env: GoogleWalletEnv = {
      GOOGLE_WALLET_ISSUER_ID: '33880000000222',
      GOOGLE_WALLET_CLIENT_EMAIL: 'wallet@likify-test.iam.gserviceaccount.com',
      GOOGLE_WALLET_PRIVATE_KEY: privatePem,
    };

    expect(isGoogleWalletConfigured(env)).toBe(true);

    const saveUrl = await signGoogleWalletSaveUrl(
      {
        publicId: 'k9Xp2mQa',
        canonicalUrl: 'https://likify.satortenet.com/c/k9Xp2mQa',
        origin: 'https://likify.satortenet.com',
        profile: {
          name: 'Marina Costa',
          job: 'Arquiteta',
          company: 'Studio Norte',
          desc: 'Projetos residenciais',
          phone: '5547999991234',
          email: 'marina@exemplo.com.br',
          site: 'https://exemplo.com.br',
          theme: 'dark',
          layout: 'card3d',
          photoAssetId: null,
          coverAssetId: null,
          coverPreset: 'carbon-metal',
          links: [],
          fields: [],
        },
      },
      env,
    );

    expect(saveUrl.startsWith('https://pay.google.com/gp/v/save/')).toBe(true);
    const token = saveUrl.slice('https://pay.google.com/gp/v/save/'.length);

    const verified = await jwtVerify(token, publicKey, { algorithms: ['RS256'] });
    expect(verified.payload.iss).toBe('wallet@likify-test.iam.gserviceaccount.com');
    expect(verified.payload.aud).toBe('google');
    expect(verified.payload.typ).toBe('savetowallet');

    const objects = (
      verified.payload.payload as {
        genericObjects: Array<{
          id: string;
          barcode: { type: string; value: string };
          hexBackgroundColor: string;
        }>;
      }
    ).genericObjects;

    expect(objects[0]?.id).toBe('33880000000222.k9Xp2mQa');
    expect(objects[0]?.barcode.type).toBe('QR_CODE');
    expect(objects[0]?.barcode.value).toBe('https://likify.satortenet.com/c/k9Xp2mQa');
    expect(objects[0]?.hexBackgroundColor).toBe('#171b2f');
  });
});
