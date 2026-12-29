export type CoverPresetCategory = '3D & Gradientes' | 'Geométrico' | 'Fotografia';

export interface CoverPreset {
  readonly id: string;
  readonly label: string;
  readonly category: CoverPresetCategory;
  /** Safe CSS background value using gradients or local /assets/*.webp paths only. */
  readonly cssBackground: string;
  /** Optional accent color for 3D card sheen matching the cover. */
  readonly accentHex: string;
}

/**
 * Curated free cover & 3D texture library shipped locally inside Likify.
 * Zero external API calls, zero hotlinks, zero third-party tracking, works offline.
 */
export const COVER_PRESETS: readonly CoverPreset[] = [
  {
    id: 'mesh-violet',
    label: 'Violeta 3D',
    category: '3D & Gradientes',
    cssBackground:
      'radial-gradient(circle at 18% 22%, #a5b4fc 0%, transparent 48%), radial-gradient(circle at 82% 78%, #6ee7b7 0%, transparent 52%), linear-gradient(135deg, #312e81 0%, #4f46e5 55%, #1e1b4b 100%)',
    accentHex: '#4f46e5',
  },
  {
    id: 'carbon-metal',
    label: 'Carvão Metálico',
    category: '3D & Gradientes',
    cssBackground:
      'radial-gradient(circle at 80% 20%, rgba(129, 140, 248, 0.42) 0%, transparent 45%), linear-gradient(135deg, #0f172a 0%, #1e293b 48%, #090d1a 100%)',
    accentHex: '#171b2f',
  },
  {
    id: 'mint-glass',
    label: 'Menta Vidro',
    category: '3D & Gradientes',
    cssBackground:
      'radial-gradient(circle at 20% 80%, #a7f3d0 0%, transparent 50%), radial-gradient(circle at 85% 20%, #e0e7ff 0%, transparent 45%), linear-gradient(135deg, #065f46 0%, #10b981 55%, #134e4a 100%)',
    accentHex: '#137455',
  },
  {
    id: 'gold-terracotta',
    label: 'Terracota & Ouro',
    category: '3D & Gradientes',
    cssBackground:
      'radial-gradient(circle at 25% 20%, #fde68a 0%, transparent 45%), radial-gradient(circle at 75% 85%, #ea580c 0%, transparent 52%), linear-gradient(135deg, #431407 0%, #9a3412 58%, #292524 100%)',
    accentHex: '#803d24',
  },
  {
    id: 'ocean-indigo',
    label: 'Índigo Executivo',
    category: '3D & Gradientes',
    cssBackground:
      'radial-gradient(circle at 75% 25%, rgba(56, 189, 248, 0.45) 0%, transparent 46%), linear-gradient(135deg, #172554 0%, #1d4ed8 52%, #0f172a 100%)',
    accentHex: '#1d4ed8',
  },
  {
    id: 'aurora-soft',
    label: 'Aurora Suave',
    category: '3D & Gradientes',
    cssBackground:
      'radial-gradient(circle at 15% 30%, #c7d2fe 0%, transparent 50%), radial-gradient(circle at 85% 25%, #a7f3d0 0%, transparent 48%), radial-gradient(circle at 55% 90%, #fbcfe8 0%, transparent 48%), linear-gradient(135deg, #eef2ff 0%, #f8fafc 100%)',
    accentHex: '#6366f1',
  },
  {
    id: 'geo-grid',
    label: 'Grade Arquitetura',
    category: 'Geométrico',
    cssBackground:
      'linear-gradient(rgba(255,255,255,0.14) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,0.14) 1px, transparent 1px), linear-gradient(135deg, #1e1b4b 0%, #4338ca 100%)',
    accentHex: '#4338ca',
  },
  {
    id: 'geo-waves',
    label: 'Diagonal Criativa',
    category: 'Geométrico',
    cssBackground:
      'repeating-linear-gradient(135deg, rgba(255,255,255,0.08) 0px, rgba(255,255,255,0.08) 12px, transparent 12px, transparent 24px), linear-gradient(135deg, #064e3b 0%, #0f766e 52%, #312e81 100%)',
    accentHex: '#0f766e',
  },
  {
    id: 'photo-cardapio',
    label: 'Gastronomia',
    category: 'Fotografia',
    cssBackground:
      "linear-gradient(180deg, rgba(23,27,47,0.15), rgba(23,27,47,0.52)), url('/assets/cardapio.webp')",
    accentHex: '#803d24',
  },
  {
    id: 'photo-cartao',
    label: 'Networking',
    category: 'Fotografia',
    cssBackground:
      "linear-gradient(180deg, rgba(23,27,47,0.15), rgba(23,27,47,0.52)), url('/assets/cartao.webp')",
    accentHex: '#4f46e5',
  },
  {
    id: 'photo-bio',
    label: 'Criadores',
    category: 'Fotografia',
    cssBackground:
      "linear-gradient(180deg, rgba(23,27,47,0.12), rgba(23,27,47,0.48)), url('/assets/bio.webp')",
    accentHex: '#137455',
  },
  {
    id: 'photo-divulgacao',
    label: 'Negócios Locais',
    category: 'Fotografia',
    cssBackground:
      "linear-gradient(180deg, rgba(23,27,47,0.15), rgba(23,27,47,0.52)), url('/assets/divulgacao.webp')",
    accentHex: '#171b2f',
  },
];

const COVER_PRESET_MAP = new Map<string, CoverPreset>(COVER_PRESETS.map((p) => [p.id, p]));

export function isValidCoverPreset(id: string): boolean {
  return COVER_PRESET_MAP.has(id);
}

export function getCoverPreset(id: string | null | undefined): CoverPreset | null {
  if (!id) return null;
  return COVER_PRESET_MAP.get(id) ?? null;
}
