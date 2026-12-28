import { describe, expect, it } from 'vitest';
import { buildQrPayload, QR_MAX_UTF8_BYTES_ECC_M } from '../../src/domain/qr';

describe('buildQrPayload', () => {
  it('builds URL payload and rejects invalid schemes', () => {
    const ok = buildQrPayload({ type: 'url', url: 'https://exemplo.com.br/menu' });
    expect(ok.ok).toBe(true);
    if (ok.ok) {
      expect(ok.payload).toBe('https://exemplo.com.br/menu');
      expect(ok.containsPublicSensitiveData).toBe(false);
    }

    const bad = buildQrPayload({ type: 'url', url: 'javascript:void(0)' });
    expect(bad.ok).toBe(false);
  });

  it('escapes special characters in Wi-Fi payload and marks public sensitive warning', () => {
    const res = buildQrPayload({
      type: 'wifi',
      ssid: 'Café;Norte:1',
      password: 'ab\\cd,ef"1',
      encryption: 'WPA',
      hidden: true,
    });
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.payload).toBe('WIFI:T:WPA;S:Café\\;Norte\\:1;P:ab\\\\cd\\,ef\\"1;H:true;;');
      expect(res.containsPublicSensitiveData).toBe(true);
    }
  });

  it('supports nopass Wi-Fi without password', () => {
    const res = buildQrPayload({
      type: 'wifi',
      ssid: 'Visitantes',
      encryption: 'nopass',
    });
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.payload).toBe('WIFI:T:nopass;S:Visitantes;;');
    }
  });

  it('builds RFC-safe vCard 3.0 preventing CRLF injection and supporting >105 UTF-8 bytes', () => {
    const res = buildQrPayload({
      type: 'vcard',
      fullName: 'Marina Costa\r\nTEL;TYPE=WORK:000',
      organization: 'Estúdio Café & Design, Ltda; SP',
      title: 'Arquiteta de Interiores',
      phone: '+5547999991234',
      email: 'marina@exemplo.com.br',
      website: 'https://exemplo.com.br/portfolio',
      note: 'Atendimento de segunda a sexta.\nAgendamento prévio.',
    });
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.byteLength).toBeGreaterThan(105);
      expect(res.payload).toContain('BEGIN:VCARD\r\nVERSION:3.0\r\n');
      expect(res.payload).toContain('ORG:Estúdio Café & Design\\, Ltda\\; SP');
      expect(res.payload).toContain('TEL;TYPE=CELL:+5547999991234');
      expect(res.payload).toContain('NOTE:Atendimento de segunda a sexta.\\nAgendamento prévio.');
      // Verify no injected standalone TEL:000 line from CRLF in fullName
      expect(res.payload).not.toMatch(/\r\nTEL;TYPE=WORK:000/);
      expect(res.containsPublicSensitiveData).toBe(true);
    }
  });

  it('enforces technical UTF-8 byte ceiling', () => {
    const huge = 'ç'.repeat(QR_MAX_UTF8_BYTES_ECC_M); // 2 bytes each
    const res = buildQrPayload({ type: 'text', text: huge });
    expect(res.ok).toBe(false);
  });
});
