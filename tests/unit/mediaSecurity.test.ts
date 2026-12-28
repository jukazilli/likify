import { describe, expect, it } from 'vitest';
import {
  inspectImageHeader,
  MEDIA_LIMITS,
  stripWebpMetadata,
  validateDerivedWebpForKind,
} from '../../src/domain/media';

function writeAscii(target: Uint8Array, offset: number, text: string): void {
  for (let i = 0; i < text.length; i += 1) {
    target[offset + i] = text.charCodeAt(i);
  }
}

function writeU32LE(target: Uint8Array, offset: number, value: number): void {
  target[offset] = value & 0xff;
  target[offset + 1] = (value >>> 8) & 0xff;
  target[offset + 2] = (value >>> 16) & 0xff;
  target[offset + 3] = (value >>> 24) & 0xff;
}

function makeChunk(fourCc: string, payload: Uint8Array): Uint8Array {
  const padded = payload.length + (payload.length % 2);
  const out = new Uint8Array(8 + padded);
  writeAscii(out, 0, fourCc);
  writeU32LE(out, 4, payload.length);
  out.set(payload, 8);
  return out;
}

function buildTestWebpWithMetadata(width: number, height: number, includeExif = true): Uint8Array {
  const vp8xPayload = new Uint8Array(10);
  // Set EXIF (0x08) and XMP (0x04) flags when metadata is present
  vp8xPayload[0] = includeExif ? 0x0c : 0x00;
  const wMinus1 = width - 1;
  const hMinus1 = height - 1;
  vp8xPayload[4] = wMinus1 & 0xff;
  vp8xPayload[5] = (wMinus1 >>> 8) & 0xff;
  vp8xPayload[6] = (wMinus1 >>> 16) & 0xff;
  vp8xPayload[7] = hMinus1 & 0xff;
  vp8xPayload[8] = (hMinus1 >>> 8) & 0xff;
  vp8xPayload[9] = (hMinus1 >>> 16) & 0xff;

  const chunks: Uint8Array[] = [makeChunk('VP8X', vp8xPayload)];
  chunks.push(makeChunk('VP8 ', new Uint8Array(16).fill(0x11)));
  if (includeExif) {
    const exifData = new TextEncoder().encode('GPS_SECRET_COORD_47S');
    chunks.push(makeChunk('EXIF', exifData));
    const xmpData = new TextEncoder().encode('<x:xmpmeta>PRIVATE</x:xmpmeta>');
    chunks.push(makeChunk('XMP ', xmpData));
  }

  let bodySize = 4;
  for (const c of chunks) bodySize += c.length;
  const out = new Uint8Array(8 + bodySize);
  writeAscii(out, 0, 'RIFF');
  writeU32LE(out, 4, bodySize);
  writeAscii(out, 8, 'WEBP');
  let cursor = 12;
  for (const c of chunks) {
    out.set(c, cursor);
    cursor += c.length;
  }
  return out;
}

describe('Media header inspection & WebP metadata stripping', () => {
  it('blocks SVG, HTML, PDF and arbitrary junk masquerading as images', () => {
    const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"></svg>');
    const html = new TextEncoder().encode('<!doctype html><script>alert(1)</script>');
    const pdf = new TextEncoder().encode('%PDF-1.7 fake content');
    expect(inspectImageHeader(svg).ok).toBe(false);
    expect(inspectImageHeader(html).ok).toBe(false);
    expect(inspectImageHeader(pdf).ok).toBe(false);
  });

  it('validates real PNG header and blocks decompression-bomb dimensions', () => {
    const pngOk = new Uint8Array(24);
    pngOk.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
    writeAscii(pngOk, 12, 'IHDR');
    pngOk[18] = 1; // width 256 (uint32 BE: 00 00 01 00)
    pngOk[22] = 1; // height 256 (uint32 BE: 00 00 01 00)
    expect(inspectImageHeader(pngOk)).toEqual({ ok: true, format: 'png', width: 256, height: 256 });

    const pngBomb = pngOk.slice();
    pngBomb[18] = 0x20; // width 8192 (> 4096)
    expect(inspectImageHeader(pngBomb).ok).toBe(false);
  });

  it('validates derived WebP limits per kind (avatar 512x512, cover 960x400, <=180 KiB)', () => {
    const avatarOk = buildTestWebpWithMetadata(512, 512, false);
    expect(validateDerivedWebpForKind(avatarOk, 'avatar').ok).toBe(true);

    const avatarTooLarge = buildTestWebpWithMetadata(600, 600, false);
    expect(validateDerivedWebpForKind(avatarTooLarge, 'avatar').ok).toBe(false);

    const coverOk = buildTestWebpWithMetadata(960, 400, false);
    expect(validateDerivedWebpForKind(coverOk, 'cover').ok).toBe(true);

    const hugeBytes = new Uint8Array(MEDIA_LIMITS.MAX_DERIVED_BYTES + 10);
    hugeBytes.set(avatarOk, 0);
    expect(validateDerivedWebpForKind(hugeBytes, 'avatar').ok).toBe(false);
  });

  it('strips EXIF and XMP chunks completely from WebP while preserving valid header', () => {
    const dirty = buildTestWebpWithMetadata(512, 512, true);
    const dirtyText = new TextDecoder('latin1').decode(dirty);
    expect(dirtyText).toContain('GPS_SECRET_COORD_47S');
    expect(dirtyText).toContain('x:xmpmeta');

    const clean = stripWebpMetadata(dirty);
    const cleanText = new TextDecoder('latin1').decode(clean);
    expect(cleanText).not.toContain('GPS_SECRET_COORD_47S');
    expect(cleanText).not.toContain('x:xmpmeta');
    expect(cleanText).not.toContain('EXIF');
    expect(cleanText).not.toContain('XMP ');

    const header = inspectImageHeader(clean);
    expect(header).toEqual({ ok: true, format: 'webp', width: 512, height: 512 });
    // VP8X flags cleared (EXIF/XMP/ICCP bits off)
    expect((clean[20] ?? 0) & 0x2c).toBe(0);
  });
});
