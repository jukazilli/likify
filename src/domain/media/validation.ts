export type MediaKind = 'avatar' | 'cover';

export const MEDIA_LIMITS = {
  MAX_RAW_UPLOAD_BYTES: 8 * 1024 * 1024, // 8 MiB raw input calibrated by ADR-001
  MAX_DERIVED_BYTES: 180 * 1024, // 180 KiB derived WebP
  MAX_SOURCE_DIMENSION: 4096,
  MAX_SOURCE_PIXELS: 16_000_000,
  AVATAR_MAX_WIDTH: 512,
  AVATAR_MAX_HEIGHT: 512,
  COVER_MAX_WIDTH: 960,
  COVER_MAX_HEIGHT: 400,
} as const;

export type AllowedImageFormat = 'webp' | 'png' | 'jpeg';

export type InspectImageResult =
  | {
      readonly ok: true;
      readonly format: AllowedImageFormat;
      readonly width: number;
      readonly height: number;
    }
  | { readonly ok: false; readonly error: string };

function readAscii(bytes: Uint8Array, offset: number, length: number): string {
  let out = '';
  for (let i = 0; i < length; i += 1) {
    out += String.fromCharCode(bytes[offset + i] ?? 0);
  }
  return out;
}

function readUint16BE(bytes: Uint8Array, offset: number): number {
  return ((bytes[offset] ?? 0) << 8) | (bytes[offset + 1] ?? 0);
}

function readUint24LE(bytes: Uint8Array, offset: number): number {
  return (bytes[offset] ?? 0) | ((bytes[offset + 1] ?? 0) << 8) | ((bytes[offset + 2] ?? 0) << 16);
}

function readUint32BE(bytes: Uint8Array, offset: number): number {
  return (
    (((bytes[offset] ?? 0) << 24) |
      ((bytes[offset + 1] ?? 0) << 16) |
      ((bytes[offset + 2] ?? 0) << 8) |
      (bytes[offset + 3] ?? 0)) >>>
    0
  );
}

function readUint32LE(bytes: Uint8Array, offset: number): number {
  return (
    ((bytes[offset] ?? 0) |
      ((bytes[offset + 1] ?? 0) << 8) |
      ((bytes[offset + 2] ?? 0) << 16) |
      ((bytes[offset + 3] ?? 0) << 24)) >>>
    0
  );
}

function writeUint32LE(target: Uint8Array, offset: number, value: number): void {
  target[offset] = value & 0xff;
  target[offset + 1] = (value >>> 8) & 0xff;
  target[offset + 2] = (value >>> 16) & 0xff;
  target[offset + 3] = (value >>> 24) & 0xff;
}

function looksLikeTextMarkupOrPdf(bytes: Uint8Array): boolean {
  const sample = readAscii(bytes, 0, Math.min(bytes.length, 64)).trimStart().toLowerCase();
  return (
    sample.startsWith('<svg') ||
    sample.startsWith('<?xml') ||
    sample.startsWith('<html') ||
    sample.startsWith('<!doctype') ||
    sample.startsWith('%pdf-')
  );
}

function parsePngDimensions(bytes: Uint8Array): InspectImageResult {
  if (bytes.length < 24) {
    return { ok: false, error: 'Arquivo PNG inválido ou truncado.' };
  }
  const ihdr = readAscii(bytes, 12, 4);
  if (ihdr !== 'IHDR') {
    return { ok: false, error: 'Cabeçalho PNG inválido.' };
  }
  const width = readUint32BE(bytes, 16);
  const height = readUint32BE(bytes, 20);
  if (width === 0 || height === 0) {
    return { ok: false, error: 'Dimensões de imagem inválidas.' };
  }
  return { ok: true, format: 'png', width, height };
}

function parseJpegDimensions(bytes: Uint8Array): InspectImageResult {
  let offset = 2;
  while (offset + 9 < bytes.length) {
    if (bytes[offset] !== 0xff) {
      return { ok: false, error: 'Cabeçalho JPEG inválido.' };
    }
    const marker = bytes[offset + 1] ?? 0;
    offset += 2;
    if (marker === 0xd8 || marker === 0xd9 || (marker >= 0xd0 && marker <= 0xd7)) {
      continue;
    }
    if (offset + 2 > bytes.length) break;
    const length = readUint16BE(bytes, offset);
    if (length < 2 || offset + length > bytes.length) {
      return { ok: false, error: 'Estrutura JPEG truncada.' };
    }
    // SOF0, SOF1, SOF2
    if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
      if (offset + 7 > bytes.length) {
        return { ok: false, error: 'Segmento SOF JPEG truncado.' };
      }
      const height = readUint16BE(bytes, offset + 3);
      const width = readUint16BE(bytes, offset + 5);
      if (width === 0 || height === 0) {
        return { ok: false, error: 'Dimensões JPEG inválidas.' };
      }
      return { ok: true, format: 'jpeg', width, height };
    }
    offset += length;
  }
  return { ok: false, error: 'Não foi possível ler as dimensões do arquivo JPEG.' };
}

function parseWebpDimensions(bytes: Uint8Array): InspectImageResult {
  if (bytes.length < 20) {
    return { ok: false, error: 'Arquivo WebP inválido ou truncado.' };
  }
  const declaredSize = readUint32LE(bytes, 4);
  if (declaredSize + 8 > bytes.length) {
    return { ok: false, error: 'Arquivo WebP truncado.' };
  }
  const chunkType = readAscii(bytes, 12, 4);
  const chunkSize = readUint32LE(bytes, 16);

  if (chunkType === 'VP8X') {
    if (chunkSize < 10 || bytes.length < 30) {
      return { ok: false, error: 'Cabeçalho VP8X inválido.' };
    }
    const width = readUint24LE(bytes, 24) + 1;
    const height = readUint24LE(bytes, 27) + 1;
    return { ok: true, format: 'webp', width, height };
  }
  if (chunkType === 'VP8 ') {
    if (bytes.length < 30) {
      return { ok: false, error: 'Quadro VP8 inválido.' };
    }
    // Verify VP8 frame start code 0x9D 0x01 0x2A at payload offset 3 (byte 23)
    if (bytes[23] !== 0x9d || bytes[24] !== 0x01 || bytes[25] !== 0x2a) {
      return { ok: false, error: 'Assinatura de quadro VP8 inválida.' };
    }
    const width = (bytes[26] ?? 0) | (((bytes[27] ?? 0) & 0x3f) << 8);
    const height = (bytes[28] ?? 0) | (((bytes[29] ?? 0) & 0x3f) << 8);
    if (width === 0 || height === 0) {
      return { ok: false, error: 'Dimensões VP8 inválidas.' };
    }
    return { ok: true, format: 'webp', width, height };
  }
  if (chunkType === 'VP8L') {
    if (bytes.length < 25 || bytes[20] !== 0x2f) {
      return { ok: false, error: 'Cabeçalho VP8L inválido.' };
    }
    const b1 = bytes[21] ?? 0;
    const b2 = bytes[22] ?? 0;
    const b3 = bytes[23] ?? 0;
    const b4 = bytes[24] ?? 0;
    const width = 1 + (((b2 & 0x3f) << 8) | b1);
    const height = 1 + (((b4 & 0x0f) << 10) | (b3 << 2) | ((b2 & 0xc0) >> 6));
    return { ok: true, format: 'webp', width, height };
  }
  return { ok: false, error: 'Formato WebP não suportado.' };
}

/**
 * Validates real magic bytes and extracts dimensions before any decode
 * to block SVG/HTML/PDF masquerading and decompression bombs.
 */
export function inspectImageHeader(bytes: Uint8Array): InspectImageResult {
  if (bytes.length < 12) {
    return { ok: false, error: 'Arquivo de imagem inválido ou vazio.' };
  }
  if (looksLikeTextMarkupOrPdf(bytes)) {
    return {
      ok: false,
      error: 'Apenas imagens JPG, PNG ou WebP são aceitas. SVG, HTML e PDF são bloqueados.',
    };
  }

  let parsed: InspectImageResult;
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    parsed = parsePngDimensions(bytes);
  } else if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    parsed = parseJpegDimensions(bytes);
  } else if (readAscii(bytes, 0, 4) === 'RIFF' && readAscii(bytes, 8, 4) === 'WEBP') {
    parsed = parseWebpDimensions(bytes);
  } else {
    return { ok: false, error: 'Formato não reconhecido. Envie uma imagem JPG, PNG ou WebP.' };
  }

  if (!parsed.ok) return parsed;

  if (
    parsed.width > MEDIA_LIMITS.MAX_SOURCE_DIMENSION ||
    parsed.height > MEDIA_LIMITS.MAX_SOURCE_DIMENSION ||
    parsed.width * parsed.height > MEDIA_LIMITS.MAX_SOURCE_PIXELS
  ) {
    return {
      ok: false,
      error: 'A resolução da imagem excede o limite de segurança permitido.',
    };
  }

  return parsed;
}

export function validateDerivedWebpForKind(bytes: Uint8Array, kind: MediaKind): InspectImageResult {
  if (bytes.length > MEDIA_LIMITS.MAX_DERIVED_BYTES) {
    return {
      ok: false,
      error: 'A imagem otimizada excede o limite de 180 KiB.',
    };
  }
  const info = inspectImageHeader(bytes);
  if (!info.ok) return info;
  if (info.format !== 'webp') {
    return { ok: false, error: 'A imagem enviada deve estar em formato WebP válido.' };
  }
  const maxW = kind === 'avatar' ? MEDIA_LIMITS.AVATAR_MAX_WIDTH : MEDIA_LIMITS.COVER_MAX_WIDTH;
  const maxH = kind === 'avatar' ? MEDIA_LIMITS.AVATAR_MAX_HEIGHT : MEDIA_LIMITS.COVER_MAX_HEIGHT;
  if (info.width > maxW || info.height > maxH) {
    return {
      ok: false,
      error: `Dimensão máxima para ${kind === 'avatar' ? 'foto' : 'capa'} é ${maxW}×${maxH} px.`,
    };
  }
  return info;
}

/**
 * Pure binary RIFF/WEBP metadata stripper.
 * Removes EXIF, XMP and ICCP chunks, clears metadata flags in VP8X,
 * and recalculates the RIFF payload length without re-encoding pixels.
 */
export function stripWebpMetadata(bytes: Uint8Array): Uint8Array {
  if (bytes.length < 12 || readAscii(bytes, 0, 4) !== 'RIFF' || readAscii(bytes, 8, 4) !== 'WEBP') {
    throw new Error('invalid_webp');
  }

  const keptChunks: Uint8Array[] = [];
  let offset = 12;

  while (offset + 8 <= bytes.length) {
    const fourCc = readAscii(bytes, offset, 4);
    const chunkSize = readUint32LE(bytes, offset + 4);
    const paddedSize = chunkSize + (chunkSize % 2);
    const chunkEnd = offset + 8 + paddedSize;

    if (chunkEnd > bytes.length) {
      throw new Error('truncated_webp_chunk');
    }

    if (fourCc === 'EXIF' || fourCc === 'XMP ' || fourCc === 'ICCP') {
      offset = chunkEnd;
      continue;
    }

    const slice = bytes.slice(offset, chunkEnd);
    if (fourCc === 'VP8X' && slice.length >= 18) {
      // Clear ICCP (0x20), EXIF (0x08), XMP (0x04) bits in VP8X flags byte (offset 8 of chunk)
      const currentFlags = slice[8] ?? 0;
      slice[8] = currentFlags & ~(0x20 | 0x08 | 0x04);
    }

    keptChunks.push(slice);
    offset = chunkEnd;
  }

  let bodyLength = 4; // 'WEBP'
  for (const chunk of keptChunks) {
    bodyLength += chunk.length;
  }

  const output = new Uint8Array(8 + bodyLength);
  // 'RIFF'
  output[0] = 0x52;
  output[1] = 0x49;
  output[2] = 0x46;
  output[3] = 0x46;
  writeUint32LE(output, 4, bodyLength);
  // 'WEBP'
  output[8] = 0x57;
  output[9] = 0x45;
  output[10] = 0x42;
  output[11] = 0x50;

  let cursor = 12;
  for (const chunk of keptChunks) {
    output.set(chunk, cursor);
    cursor += chunk.length;
  }
  return output;
}
