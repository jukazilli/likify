import { describe, expect, it } from 'vitest';
import jsQR from 'jsqr';
import { PNG } from 'pngjs';
import {
  buildQrPayload,
  generateQrPngBuffer,
  generateQrSvg,
  QR_QUIET_ZONE_MODULES,
  type QrPayloadInput,
} from '../../src/domain/qr';

function decodePngQr(pngBytes: Uint8Array): string | null {
  const png = PNG.sync.read(Buffer.from(pngBytes));
  const decoded = jsQR(new Uint8ClampedArray(png.data), png.width, png.height);
  return decoded ? decoded.data : null;
}

describe('QR Code generation and independent decoding (jsQR + pngjs)', () => {
  const cases: readonly { readonly name: string; readonly input: QrPayloadInput }[] = [
    {
      name: 'URL',
      input: { type: 'url', url: 'https://exemplo.com.br/cardapio-especial?mesa=12' },
    },
    {
      name: 'UTF-8 accented text (>105 bytes)',
      input: {
        type: 'text',
        text: 'Olá! Este é um aviso em português com acentuação completa: coração, açúcar, café, ação, promoção especial de verão até às 22h no endereço principal.',
      },
    },
    {
      name: 'WhatsApp',
      input: {
        type: 'whatsapp',
        phone: '+5547999991234',
        message: 'Olá! Vim pelo QR Code do balcão.',
      },
    },
    {
      name: 'E-mail',
      input: {
        type: 'email',
        email: 'contato@exemplo.com.br',
        subject: 'Orçamento',
        body: 'Gostaria de informações sobre os serviços.',
      },
    },
    {
      name: 'Wi-Fi',
      input: {
        type: 'wifi',
        ssid: 'Cafe_Norte',
        password: 'SenhaSegura#2026',
        encryption: 'WPA',
      },
    },
    {
      name: 'vCard 3.0 (>200 bytes)',
      input: {
        type: 'vcard',
        fullName: 'João Pedro Oliveira',
        organization: 'Oficina Criativa',
        title: 'Designer Gráfico',
        phone: '+5547999991234',
        email: 'joao@exemplo.com.br',
        website: 'https://exemplo.com.br/joao',
        note: 'Atendimento comercial de segunda a sexta-feira.',
      },
    },
  ];

  for (const testCase of cases) {
    it(`round-trips ${testCase.name} with exact byte equality`, async () => {
      const built = buildQrPayload(testCase.input);
      expect(built.ok).toBe(true);
      if (!built.ok) return;

      if (testCase.name.includes('>200 bytes')) {
        expect(built.byteLength).toBeGreaterThan(200);
      }

      const pngBytes = await generateQrPngBuffer(built.payload, {
        color: '#141b2d',
        ecLevel: 'M',
        width: 900,
      });

      const decoded = decodePngQr(pngBytes);
      expect(decoded).toBe(built.payload);
    });
  }

  it('produces crisp accessible SVG with mandatory 4-module quiet zone', async () => {
    const svg = await generateQrSvg('https://exemplo.com.br', {
      color: '#4f46e5',
      ecLevel: 'M',
      ariaLabel: 'QR de teste',
    });
    expect(svg).toContain('role="img"');
    expect(svg).toContain('aria-label="QR de teste"');
    expect(svg).toContain('shape-rendering="crispEdges"');
    expect(svg).toContain('#4f46e5');
    // Quiet zone verification: dark module path (matching #4f46e5) must start at >= margin (4)
    const viewBoxMatch = /viewBox="0 0 (\d+) (\d+)"/.exec(svg);
    expect(viewBoxMatch).not.toBeNull();
    const darkPathMatch =
      /<path[^>]*stroke="#4f46e5"[^>]*d="M(\d+(?:\.\d+)?)\s+(\d+(?:\.\d+)?)/.exec(svg);
    expect(darkPathMatch).not.toBeNull();
    if (darkPathMatch) {
      const x = Number(darkPathMatch[1]);
      const y = Number(darkPathMatch[2]);
      expect(x).toBeGreaterThanOrEqual(QR_QUIET_ZONE_MODULES);
      expect(y).toBeGreaterThanOrEqual(QR_QUIET_ZONE_MODULES);
    }
  });
});
