import { importPKCS8, SignJWT } from 'jose';
import type { ProfileData, ProfileTheme } from '../src/domain/profiles';

export interface GoogleWalletEnv {
  readonly GOOGLE_WALLET_ISSUER_ID?: string;
  readonly GOOGLE_WALLET_CLIENT_EMAIL?: string;
  readonly GOOGLE_WALLET_PRIVATE_KEY?: string;
  readonly GOOGLE_WALLET_CLASS_SUFFIX?: string;
}

export interface GoogleWalletPassInput {
  readonly publicId: string;
  readonly canonicalUrl: string;
  readonly origin: string;
  readonly profile: ProfileData;
}

const THEME_HEX: Readonly<Record<ProfileTheme, string>> = {
  light: '#4f46e5',
  dark: '#171b2f',
  mint: '#137455',
  violet: '#4f46e5',
};

export function isGoogleWalletConfigured(env: GoogleWalletEnv): boolean {
  return Boolean(
    env.GOOGLE_WALLET_ISSUER_ID?.trim() &&
    env.GOOGLE_WALLET_CLIENT_EMAIL?.trim() &&
    env.GOOGLE_WALLET_PRIVATE_KEY?.trim(),
  );
}

/**
 * Builds an official Google Wallet Generic Pass `savetowallet` JWT payload
 * with an embedded QR Code pointing to the card's short canonical URL.
 */
export function buildGoogleWalletGenericPassPayload(
  input: GoogleWalletPassInput,
  env: GoogleWalletEnv,
): Record<string, unknown> {
  const issuerId = (env.GOOGLE_WALLET_ISSUER_ID ?? '').trim();
  const clientEmail = (env.GOOGLE_WALLET_CLIENT_EMAIL ?? '').trim();
  const classSuffix = (env.GOOGLE_WALLET_CLASS_SUFFIX ?? 'likify_card_v1').trim();
  const safeId = input.publicId.replace(/[^A-Za-z0-9_.-]/g, '_');
  const subtitle = [input.profile.job, input.profile.company].filter(Boolean).join(' · ');
  const shortDisplay = input.canonicalUrl.replace(/^https?:\/\//i, '');
  const cleanOrigin = input.origin.replace(/\/+$/, '');

  const textModulesData: Array<{ id: string; header: string; body: string }> = [];
  if (input.profile.phone) {
    textModulesData.push({ id: 'phone', header: 'WhatsApp', body: `+${input.profile.phone}` });
  }
  if (input.profile.email) {
    textModulesData.push({ id: 'email', header: 'E-mail', body: input.profile.email });
  }
  if (input.profile.site) {
    textModulesData.push({ id: 'site', header: 'Site', body: input.profile.site });
  }

  return {
    iss: clientEmail,
    aud: 'google',
    typ: 'savetowallet',
    iat: Math.floor(Date.now() / 1000),
    origins: [cleanOrigin],
    payload: {
      genericObjects: [
        {
          id: `${issuerId}.${safeId}`,
          classId: `${issuerId}.${classSuffix}`,
          state: 'ACTIVE',
          hexBackgroundColor: THEME_HEX[input.profile.theme] ?? '#4f46e5',
          logo: {
            sourceUri: {
              uri: `${cleanOrigin}/assets/icon-192.png`,
            },
            contentDescription: {
              defaultValue: { language: 'pt-BR', value: 'Likify' },
            },
          },
          cardTitle: {
            defaultValue: { language: 'pt-BR', value: 'Likify' },
          },
          header: {
            defaultValue: { language: 'pt-BR', value: input.profile.name },
          },
          ...(subtitle
            ? {
                subheader: {
                  defaultValue: { language: 'pt-BR', value: subtitle },
                },
              }
            : {}),
          barcode: {
            type: 'QR_CODE',
            value: input.canonicalUrl,
            alternateText: shortDisplay,
          },
          ...(textModulesData.length > 0 ? { textModulesData } : {}),
        },
      ],
    },
  };
}

/**
 * Signs a real Google Wallet Generic Pass JWT with RS256 using Web Crypto (`jose`).
 * Works natively inside Cloudflare Workers V8 runtime with zero Node.js crypto polyfills.
 */
export async function signGoogleWalletSaveUrl(
  input: GoogleWalletPassInput,
  env: GoogleWalletEnv,
): Promise<string> {
  if (!isGoogleWalletConfigured(env)) {
    throw new Error('Google Wallet não configurado neste ambiente.');
  }
  const pem = (env.GOOGLE_WALLET_PRIVATE_KEY ?? '').replace(/\\n/g, '\n').trim();
  const privateKey = await importPKCS8(pem, 'RS256');
  const payload = buildGoogleWalletGenericPassPayload(input, env);

  const token = await new SignJWT(payload)
    .setProtectedHeader({ alg: 'RS256', typ: 'JWT' })
    .sign(privateKey);

  return `https://pay.google.com/gp/v/save/${token}`;
}
