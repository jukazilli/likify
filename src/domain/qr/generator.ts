import QRCode from 'qrcode';

export const QR_QUIET_ZONE_MODULES = 4;

export const QR_COLORS = [
  { hex: '#141b2d', label: 'Carvão' },
  { hex: '#4f46e5', label: 'Violeta Likify' },
  { hex: '#136c52', label: 'Verde menta escuro' },
  { hex: '#803d24', label: 'Terracota' },
] as const;

export type QrColorHex = (typeof QR_COLORS)[number]['hex'];

export const QR_EXPORT_SIZES = [600, 900, 1200] as const;
export type QrExportSize = (typeof QR_EXPORT_SIZES)[number];

export type QrErrorCorrectionLevel = 'L' | 'M' | 'Q' | 'H';

export interface QrRenderOptions {
  readonly color?: QrColorHex;
  readonly ecLevel?: QrErrorCorrectionLevel;
  readonly ariaLabel?: string;
}

export interface QrPngOptions extends QrRenderOptions {
  readonly width?: QrExportSize;
}

function escapeXmlAttribute(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
}

function assertAllowedColor(color: string): string {
  const found = QR_COLORS.find((item) => item.hex.toLowerCase() === color.toLowerCase());
  return found ? found.hex : '#141b2d';
}

/**
 * Generates an accessible, crisp SVG QR Code with automatic version/mask selection
 * and a mandatory 4-module quiet zone around the matrix.
 */
export async function generateQrSvg(
  payload: string,
  options: QrRenderOptions = {},
): Promise<string> {
  const dark = assertAllowedColor(options.color ?? '#141b2d');
  const ecLevel = options.ecLevel ?? 'M';
  const ariaLabel = escapeXmlAttribute(options.ariaLabel ?? 'QR Code gerado pelo Likify');

  const rawSvg = await QRCode.toString(payload, {
    type: 'svg',
    margin: QR_QUIET_ZONE_MODULES,
    errorCorrectionLevel: ecLevel,
    color: {
      dark,
      light: '#ffffff',
    },
  });

  // Preserve the exact viewBox emitted by qrcode, add role/aria-label and crispEdges without duplicating XML attributes.
  const extras = [
    rawSvg.includes('xmlns=') ? '' : 'xmlns="http://www.w3.org/2000/svg"',
    'role="img"',
    `aria-label="${ariaLabel}"`,
    rawSvg.includes('shape-rendering=') ? '' : 'shape-rendering="crispEdges"',
  ]
    .filter(Boolean)
    .join(' ');
  return rawSvg.replace('<svg ', `<svg ${extras} `);
}

/**
 * Generates a PNG Data URL suitable for direct client-side download.
 */
export async function generateQrPngDataUrl(
  payload: string,
  options: QrPngOptions = {},
): Promise<string> {
  const dark = assertAllowedColor(options.color ?? '#141b2d');
  const width = options.width ?? 900;
  const ecLevel = options.ecLevel ?? 'M';

  return QRCode.toDataURL(payload, {
    type: 'image/png',
    width,
    margin: QR_QUIET_ZONE_MODULES,
    errorCorrectionLevel: ecLevel,
    color: {
      dark,
      light: '#ffffff',
    },
  });
}

/**
 * Generates a PNG Buffer (Node.js runtime / independent decoder verification).
 */
export async function generateQrPngBuffer(
  payload: string,
  options: QrPngOptions = {},
): Promise<Uint8Array> {
  const dark = assertAllowedColor(options.color ?? '#141b2d');
  const width = options.width ?? 900;
  const ecLevel = options.ecLevel ?? 'M';

  const buffer = await QRCode.toBuffer(payload, {
    type: 'png',
    width,
    margin: QR_QUIET_ZONE_MODULES,
    errorCorrectionLevel: ecLevel,
    color: {
      dark,
      light: '#ffffff',
    },
  });

  return new Uint8Array(buffer);
}
