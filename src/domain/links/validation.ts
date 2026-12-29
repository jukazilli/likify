import { buildWhatsAppLink, QR_COLORS, validateExternalUrl, type QrColorHex } from '../qr';
import type { DynamicDestination, DynamicLinkStatus } from './types';

export const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const PUBLIC_ID_PATTERN = /^[A-Za-z0-9_-]{8,32}$/;

const BASE62_ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
const SHORT_ID_DEFAULT_LENGTH = 8;

const RESERVED_PUBLIC_IDS = new Set([
  'admin',
  'api',
  'blog',
  'carteira',
  'dashboard',
  'entrar',
  'health',
  'instalar',
  'login',
  'logout',
  'painel',
  'preview',
  'privacidade',
  'robots',
  'sitemap',
  'sobre',
  'termos',
]);

const BOT_OR_PREVIEW_UA_PATTERN =
  /(bot|crawler|spider|preview|whatsapp\/|facebookexternalhit|facebot|slackbot|twitterbot|telegrambot|discordbot|linkedinbot|googlebot|bingbot|applebot|duckduckbot|yandexbot|uptimerobot|pingdom|curl\/|wget\/|python-requests|go-http-client|headlesschrome)/i;

export function isUuid(value: string): boolean {
  return UUID_PATTERN.test(value);
}

export function isValidPublicId(value: string): boolean {
  if (!PUBLIC_ID_PATTERN.test(value)) {
    return false;
  }
  return !RESERVED_PUBLIC_IDS.has(value.toLowerCase());
}

export function validateLinkName(
  raw: string,
): { readonly ok: true; readonly name: string } | { readonly ok: false; readonly error: string } {
  const name = raw.replace(/[\r\n\t]+/g, ' ').trim();
  if (!name) {
    return { ok: false, error: 'Informe um nome para identificar seu QR Code.' };
  }
  if (name.length > 80) {
    return { ok: false, error: 'O nome deve ter no máximo 80 caracteres.' };
  }
  return { ok: true, name };
}

export function normalizeQrColor(raw: unknown): QrColorHex {
  if (typeof raw !== 'string') return '#141b2d';
  const match = QR_COLORS.find((c) => c.hex.toLowerCase() === raw.toLowerCase());
  return match ? match.hex : '#141b2d';
}

export type ValidateDestinationResult =
  | { readonly ok: true; readonly destination: DynamicDestination }
  | { readonly ok: false; readonly error: string; readonly field?: string };

export function validateDynamicDestination(input: unknown): ValidateDestinationResult {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    return { ok: false, error: 'Destino inválido.' };
  }
  const obj = input as Record<string, unknown>;
  const type = obj.type;

  if (type === 'url') {
    const rawUrl = typeof obj.url === 'string' ? obj.url : '';
    const check = validateExternalUrl(rawUrl);
    if (!check.ok) {
      return { ok: false, error: check.error, field: 'url' };
    }
    return { ok: true, destination: { type: 'url', url: check.normalizedUrl } };
  }

  if (type === 'text') {
    const rawText = typeof obj.text === 'string' ? obj.text.trim() : '';
    if (!rawText) {
      return { ok: false, error: 'Escreva a mensagem de texto.', field: 'text' };
    }
    if (rawText.length > 2000) {
      return { ok: false, error: 'A mensagem deve ter no máximo 2.000 caracteres.', field: 'text' };
    }
    return { ok: true, destination: { type: 'text', text: rawText } };
  }

  if (type === 'whatsapp') {
    const rawPhone = typeof obj.phone === 'string' ? obj.phone : '';
    const rawMessage = typeof obj.message === 'string' ? obj.message.trim() : '';
    const wa = buildWhatsAppLink(rawPhone, rawMessage);
    if (!wa.ok) {
      return { ok: false, error: wa.error, field: 'phone' };
    }
    return {
      ok: true,
      destination: {
        type: 'whatsapp',
        phone: wa.digits,
        message: rawMessage,
        url: wa.url,
      },
    };
  }

  if (type === 'card' || type === 'bio') {
    const profileId = typeof obj.profileId === 'string' ? obj.profileId.trim() : '';
    if (!isUuid(profileId)) {
      return { ok: false, error: 'Referência de perfil inválida.', field: 'profileId' };
    }
    return { ok: true, destination: { type, profileId } };
  }

  return { ok: false, error: 'Tipo de destino não suportado.' };
}

/**
 * Encodes random bytes (>= 12 bytes = 96 bits of entropy) as a URL-safe public_id.
 */
export function encodePublicIdFromBytes(bytes: Uint8Array): string {
  if (bytes.length < 12) {
    throw new Error('public_id exige ao menos 96 bits (12 bytes) de entropia.');
  }
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  let output = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i] ?? 0;
    const b1 = bytes[i + 1] ?? 0;
    const b2 = bytes[i + 2] ?? 0;
    const triplet = (b0 << 16) | (b1 << 8) | b2;
    output += alphabet[(triplet >> 18) & 0x3f];
    output += alphabet[(triplet >> 12) & 0x3f];
    if (i + 1 < bytes.length) output += alphabet[(triplet >> 6) & 0x3f];
    if (i + 2 < bytes.length) output += alphabet[triplet & 0x3f];
  }
  return output;
}

/**
 * Encodes random bytes into a compact Base62 public_id using rejection sampling
 * (zero modulo bias; skips values >= 248 so 248 % 62 === 0).
 */
export function encodeShortBase62FromBytes(
  bytes: Uint8Array,
  length = SHORT_ID_DEFAULT_LENGTH,
): string {
  if (length < 8 || length > 32) {
    throw new Error('length de public_id curto deve estar entre 8 e 32 caracteres.');
  }
  let output = '';
  for (let i = 0; i < bytes.length && output.length < length; i += 1) {
    const val = bytes[i] ?? 255;
    if (val >= 248) continue; // rejection sampling for uniform Base62 distribution
    output += BASE62_ALPHABET[val % 62];
  }
  if (output.length < length) {
    throw new Error('Entropia insuficiente para gerar public_id Base62 sem viés.');
  }
  return output;
}

/**
 * Generates a collision-resistant, URL-friendly Base62 public_id (default 8 chars,
 * 62^8 ≈ 2.18e14 combinations) while skipping reserved route names.
 */
export function generateShortBase62Id(length = SHORT_ID_DEFAULT_LENGTH): string {
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const bytes = new Uint8Array(Math.max(24, length * 3));
    crypto.getRandomValues(bytes);
    try {
      const candidate = encodeShortBase62FromBytes(bytes, length);
      if (isValidPublicId(candidate)) {
        return candidate;
      }
    } catch {
      // retry if extreme rejection sequence occurred
    }
  }
  throw new Error('Falha ao gerar public_id curto após múltiplas tentativas.');
}

export function canTransitionLinkStatus(
  current: DynamicLinkStatus,
  target: DynamicLinkStatus,
  actor: 'owner' | 'moderator',
): boolean {
  if (current === 'deleted') {
    return false;
  }
  if (current === target) {
    return false;
  }
  if (actor === 'moderator') {
    return target === 'suspended' || (current === 'suspended' && target === 'active');
  }
  // Owner transitions
  if (current === 'suspended') {
    // Owner cannot reactivate a moderated/suspended link, only delete it permanently.
    return target === 'deleted';
  }
  if (current === 'active') {
    return target === 'paused' || target === 'deleted';
  }
  if (current === 'paused') {
    return target === 'active' || target === 'deleted';
  }
  return false;
}

export function buildCanonicalShortUrl(origin: string, publicId: string): string {
  const cleanOrigin = origin.replace(/\/+$/, '');
  return `${cleanOrigin}/q/${publicId}`;
}

export function isBotOrPrefetch(method: string, headers: Headers): boolean {
  if (method.toUpperCase() !== 'GET') {
    return true;
  }
  const purpose = [
    headers.get('Purpose'),
    headers.get('Sec-Purpose'),
    headers.get('X-Purpose'),
    headers.get('X-Moz'),
  ]
    .filter((v): v is string => typeof v === 'string')
    .join(' ')
    .toLowerCase();

  if (
    purpose.includes('prefetch') ||
    purpose.includes('preview') ||
    purpose.includes('prerender')
  ) {
    return true;
  }

  const ua = headers.get('User-Agent') ?? '';
  if (!ua.trim()) {
    return true;
  }
  return BOT_OR_PREVIEW_UA_PATTERN.test(ua);
}

export function summarizeDestination(destination: DynamicDestination): string {
  switch (destination.type) {
    case 'url':
      return destination.url;
    case 'whatsapp':
      return destination.url;
    case 'text':
      return destination.text.length > 100
        ? `${destination.text.slice(0, 100)}…`
        : destination.text;
    case 'card':
      return `Cartão digital (${destination.profileId.slice(0, 8)})`;
    case 'bio':
      return `Página de links (${destination.profileId.slice(0, 8)})`;
  }
}
