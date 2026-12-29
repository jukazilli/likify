import { describe, expect, it } from 'vitest';
import {
  buildCanonicalShortUrl,
  canTransitionLinkStatus,
  encodePublicIdFromBytes,
  encodeShortBase62FromBytes,
  generateShortBase62Id,
  isBotOrPrefetch,
  isValidPublicId,
  validateDynamicDestination,
} from '../../src/domain/links';

describe('Dynamic links domain', () => {
  it('supports 8-char Base62 short IDs and remains backwards compatible with 22-char legacy IDs', () => {
    expect(() => encodePublicIdFromBytes(new Uint8Array(8))).toThrow();
    const id16 = encodePublicIdFromBytes(new Uint8Array(16).fill(0xab));
    expect(id16.length).toBe(22);
    expect(isValidPublicId(id16)).toBe(true);

    const shortFromBytes = encodeShortBase62FromBytes(
      new Uint8Array([0, 1, 61, 248, 255, 10, 20, 30, 40, 50, 60]),
      8,
    );
    expect(shortFromBytes).toMatch(/^[A-Za-z0-9]{8}$/);

    const generated = generateShortBase62Id(8);
    expect(generated).toMatch(/^[A-Za-z0-9]{8}$/);
    expect(isValidPublicId(generated)).toBe(true);

    expect(isValidPublicId('short')).toBe(false);
    expect(isValidPublicId('1234567')).toBe(false);
    expect(isValidPublicId('admin')).toBe(false);
    expect(isValidPublicId('carteira')).toBe(false);
  });

  it('builds canonical short URL as single source of truth', () => {
    expect(buildCanonicalShortUrl('https://likify.satortenet.com/', 'AbCdEfGhIjKlMnOpQrStUv')).toBe(
      'https://likify.satortenet.com/q/AbCdEfGhIjKlMnOpQrStUv',
    );
  });

  it('enforces status transitions (owner cannot reactivate suspended, deleted is final)', () => {
    expect(canTransitionLinkStatus('active', 'paused', 'owner')).toBe(true);
    expect(canTransitionLinkStatus('paused', 'active', 'owner')).toBe(true);
    expect(canTransitionLinkStatus('active', 'deleted', 'owner')).toBe(true);
    expect(canTransitionLinkStatus('paused', 'deleted', 'owner')).toBe(true);
    expect(canTransitionLinkStatus('suspended', 'active', 'owner')).toBe(false);
    expect(canTransitionLinkStatus('suspended', 'paused', 'owner')).toBe(false);
    expect(canTransitionLinkStatus('suspended', 'deleted', 'owner')).toBe(true);
    expect(canTransitionLinkStatus('suspended', 'active', 'moderator')).toBe(true);
    expect(canTransitionLinkStatus('deleted', 'active', 'moderator')).toBe(false);
    expect(canTransitionLinkStatus('deleted', 'paused', 'owner')).toBe(false);
  });

  it('validates dynamic destinations including SSRF/loop defense', () => {
    expect(validateDynamicDestination({ type: 'url', url: 'https://example.com' }).ok).toBe(true);
    expect(validateDynamicDestination({ type: 'url', url: 'http://127.0.0.1' }).ok).toBe(false);
    expect(
      validateDynamicDestination({ type: 'url', url: 'https://likify.satortenet.com/q/abc' }).ok,
    ).toBe(false);
    expect(validateDynamicDestination({ type: 'text', text: 'Olá mundo' }).ok).toBe(true);
    expect(
      validateDynamicDestination({ type: 'whatsapp', phone: '+5547999991234', message: 'Oi' }).ok,
    ).toBe(true);
  });

  it('filters HEAD, prefetch headers, and known bot/preview user agents', () => {
    expect(isBotOrPrefetch('HEAD', new Headers({ 'User-Agent': 'Mozilla/5.0 Chrome/120' }))).toBe(
      true,
    );
    expect(
      isBotOrPrefetch(
        'GET',
        new Headers({ 'User-Agent': 'Mozilla/5.0', 'Sec-Purpose': 'prefetch' }),
      ),
    ).toBe(true);
    expect(isBotOrPrefetch('GET', new Headers({ 'User-Agent': 'WhatsApp/2.23.20' }))).toBe(true);
    expect(isBotOrPrefetch('GET', new Headers({ 'User-Agent': 'Googlebot/2.1' }))).toBe(true);
    expect(
      isBotOrPrefetch(
        'GET',
        new Headers({ 'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0)' }),
      ),
    ).toBe(false);
  });
});
