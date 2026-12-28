import { describe, expect, it } from 'vitest';
import { buildWhatsAppLink } from '../../src/domain/qr';

describe('buildWhatsAppLink', () => {
  it('builds a valid wa.me URL for a Brazilian mobile number with accents and emoji', () => {
    const res = buildWhatsAppLink('+55 (47) 99999-1234', 'Olá! Quero orçamento ☕');
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.digits).toBe('5547999991234');
      expect(res.formattedE164).toBe('+5547999991234');
      expect(res.url).toBe(
        `https://wa.me/5547999991234?text=${encodeURIComponent('Olá! Quero orçamento ☕')}`,
      );
    }
  });

  it('builds a clean wa.me URL without text when message is empty', () => {
    const res = buildWhatsAppLink('5511987654321', '   ');
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.url).toBe('https://wa.me/5511987654321');
    }
  });

  it('accepts valid international E.164 numbers', () => {
    const res = buildWhatsAppLink('14155552671', 'Hello');
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.url).toContain('https://wa.me/14155552671?text=Hello');
    }
  });

  it('rejects invalid numbers and oversized messages', () => {
    expect(buildWhatsAppLink('').ok).toBe(false);
    expect(buildWhatsAppLink('12345').ok).toBe(false);
    expect(buildWhatsAppLink('999999999999999').ok).toBe(false);
    expect(buildWhatsAppLink('5547999991234', 'a'.repeat(1001)).ok).toBe(false);
  });
});
