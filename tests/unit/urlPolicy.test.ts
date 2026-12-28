import { describe, expect, it } from 'vitest';
import { validateExternalUrl } from '../../src/domain/qr';

describe('validateExternalUrl', () => {
  it('accepts valid https and http URLs', () => {
    const res1 = validateExternalUrl('https://exemplo.com.br/cardapio?dia=28');
    expect(res1.ok).toBe(true);
    if (res1.ok) {
      expect(res1.normalizedUrl).toBe('https://exemplo.com.br/cardapio?dia=28');
    }

    const res2 = validateExternalUrl('http://satortenet.com');
    expect(res2.ok).toBe(true);
  });

  it('rejects empty, oversized and control-char URLs', () => {
    expect(validateExternalUrl('').ok).toBe(false);
    expect(validateExternalUrl(`https://exemplo.com.br/${'a'.repeat(2050)}`).ok).toBe(false);
    expect(validateExternalUrl('https://exemplo.com.br/\npath').ok).toBe(false);
  });

  it('rejects dangerous schemes', () => {
    expect(validateExternalUrl('javascript:alert(1)').ok).toBe(false);
    expect(validateExternalUrl('data:text/html,<script>alert(1)</script>').ok).toBe(false);
    expect(validateExternalUrl('file:///etc/passwd').ok).toBe(false);
    expect(validateExternalUrl('ftp://exemplo.com.br/arquivo').ok).toBe(false);
  });

  it('rejects embedded credentials', () => {
    expect(validateExternalUrl('https://user:pass@exemplo.com.br').ok).toBe(false);
    expect(validateExternalUrl('https://user@exemplo.com.br').ok).toBe(false);
  });

  it('rejects localhost, internal hosts, and private/loopback IPs (SSRF defense)', () => {
    expect(validateExternalUrl('http://localhost:3000').ok).toBe(false);
    expect(validateExternalUrl('http://account.internal/api').ok).toBe(false);
    expect(validateExternalUrl('http://printer.local').ok).toBe(false);
    expect(validateExternalUrl('http://127.0.0.1/admin').ok).toBe(false);
    expect(validateExternalUrl('http://10.0.0.1').ok).toBe(false);
    expect(validateExternalUrl('http://172.16.0.5').ok).toBe(false);
    expect(validateExternalUrl('http://192.168.1.1').ok).toBe(false);
    expect(validateExternalUrl('http://169.254.169.254/latest/meta-data').ok).toBe(false);
    expect(validateExternalUrl('http://0.0.0.0').ok).toBe(false);
    expect(validateExternalUrl('http://[::1]/').ok).toBe(false);
    expect(validateExternalUrl('http://[fd00::1]/').ok).toBe(false);
    expect(validateExternalUrl('http://[fe80::1]/').ok).toBe(false);
  });

  it('rejects internal Likify redirect/management loops', () => {
    expect(validateExternalUrl('https://likify.satortenet.com/q/abc123').ok).toBe(false);
    expect(validateExternalUrl('https://likify.satortenet.com/api/v1/health').ok).toBe(false);
    expect(validateExternalUrl('https://likify.satortenet.com/painel').ok).toBe(false);
    // Public informational pages remain allowed.
    expect(validateExternalUrl('https://likify.satortenet.com/blog').ok).toBe(true);
  });
});
