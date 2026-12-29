import { describe, expect, it } from 'vitest';
import { generateProfileVCard, validateProfileData } from '../../src/domain/profiles';

describe('Profiles domain & vCard 3.0', () => {
  it('validates card with custom fields and omits completely blank rows', () => {
    const res = validateProfileData('card', {
      name: 'Marina Costa',
      job: 'Arquiteta',
      company: 'Studio Norte',
      desc: 'Projetos residenciais',
      phone: '+55 (47) 99999-1234',
      email: 'marina@exemplo.com.br',
      site: 'https://exemplo.com.br',
      theme: 'mint',
      layout: 'classic',
      links: [
        { label: 'Instagram', url: 'https://instagram.com/marina' },
        { label: '', url: '' },
      ],
      fields: [
        { label: 'Horário', type: 'text', value: 'Seg a Sex, 9h às 18h' },
        { label: 'Agendar', type: 'url', value: 'https://exemplo.com.br/agenda' },
      ],
    });
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.data.links.length).toBe(1);
      expect(res.data.fields.length).toBe(2);
      expect(res.data.phone).toBe('5547999991234');
    }
  });

  it('rejects >20 links, >15 custom fields, and SSRF URLs', () => {
    expect(
      validateProfileData('bio', {
        name: 'Bio',
        links: Array.from({ length: 21 }, (_, i) => ({
          label: `L${i}`,
          url: `https://example.com/${i}`,
        })),
      }).ok,
    ).toBe(false);

    expect(
      validateProfileData('card', {
        name: 'Card',
        fields: Array.from({ length: 16 }, (_, i) => ({
          label: `F${i}`,
          type: 'text',
          value: 'ok',
        })),
      }).ok,
    ).toBe(false);

    expect(
      validateProfileData('card', {
        name: 'Card',
        site: 'http://127.0.0.1/internal',
      }).ok,
    ).toBe(false);
  });

  it('generates safe RFC vCard 3.0 omitting empty fields and neutralizing CRLF injection', () => {
    const vcf = generateProfileVCard({
      name: 'João Pedro\r\nTEL:000',
      job: 'Consultor; Sênior',
      company: 'Café, Norte & Co',
      desc: 'Atendimento em São Paulo',
      phone: '5547999991234',
      email: '',
      site: '',
      theme: 'light',
      layout: 'classic',
      photoAssetId: null,
      coverAssetId: null,
      coverPreset: null,
      links: [],
      fields: [{ label: 'Horário', type: 'text', value: '9h às 18h' }],
    });
    expect(vcf).toContain('BEGIN:VCARD\r\nVERSION:3.0\r\n');
    expect(vcf).toContain('TITLE:Consultor\\; Sênior');
    expect(vcf).toContain('ORG:Café\\, Norte & Co');
    expect(vcf).toContain('TEL;TYPE=CELL:+5547999991234');
    expect(vcf).not.toContain('EMAIL:');
    expect(vcf).not.toContain('URL:');
    expect(vcf).not.toMatch(/\r\nTEL:000/);
    expect(vcf).toContain('Horário: 9h às 18h');
  });
});
