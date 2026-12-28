import { describe, expect, it } from 'vitest';
import {
  buildCanonicalShortUrl,
  canTransitionLinkStatus,
  encodePublicIdFromBytes,
  isBotOrPrefetch,
  isValidPublicId,
  validateDynamicDestination,
} from '../../src/domain/links';

describe('Dynamic links domain', () => {
  it('enforces >= 96 bits of entropy for public_id', () => {
    expect(() => encodePublicIdFromBytes(new Uint8Array(8))).toThrow();
    const id16 = encodePublicIdFromBytes(new Uint8Array(16).fill(0xab));
    expect(id16.length).toBe(22);
    expect(isValidPublicId(id16)).toBe(true);
    expect(isValidPublicId('short')).toBe(false);
    expect(isValidPublicId('admin')).toBe(false);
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
