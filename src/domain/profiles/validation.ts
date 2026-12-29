import { z } from 'zod';
import { isUuid, LIKIFY_QUOTAS } from '../links';
import { buildWhatsAppLink, validateExternalUrl } from '../qr';
import { isValidCoverPreset } from './coverGallery';
import {
  CUSTOM_FIELD_TYPES,
  PROFILE_LAYOUTS,
  PROFILE_THEMES,
  type CustomFieldType,
  type ProfileCustomField,
  type ProfileData,
  type ProfileKind,
  type ProfileLayout,
  type ProfileLinkItem,
  type ProfileTheme,
} from './types';

const EMAIL_SCHEMA = z.email().max(254);

function sanitizeSingleLine(value: unknown, maxLength: number): string {
  if (typeof value !== 'string') return '';
  return value
    .replace(/[\r\n\t]+/g, ' ')
    .trim()
    .slice(0, maxLength + 1);
}

function sanitizeMultiline(value: unknown, maxLength: number): string {
  if (typeof value !== 'string') return '';
  return value
    .replace(/\r\n/g, '\n')
    .trim()
    .slice(0, maxLength + 1);
}

function normalizeTheme(raw: unknown): ProfileTheme {
  return typeof raw === 'string' && (PROFILE_THEMES as readonly string[]).includes(raw)
    ? (raw as ProfileTheme)
    : 'light';
}

function normalizeLayout(raw: unknown): ProfileLayout {
  return typeof raw === 'string' && (PROFILE_LAYOUTS as readonly string[]).includes(raw)
    ? (raw as ProfileLayout)
    : 'classic';
}

export type ValidateProfileResult =
  | { readonly ok: true; readonly data: ProfileData }
  | { readonly ok: false; readonly error: string; readonly field?: string };

export function validateProfileData(kind: ProfileKind, rawInput: unknown): ValidateProfileResult {
  if (typeof rawInput !== 'object' || rawInput === null || Array.isArray(rawInput)) {
    return { ok: false, error: 'Dados do perfil inválidos.' };
  }
  const obj = rawInput as Record<string, unknown>;

  const name = sanitizeSingleLine(obj.name, 80);
  if (!name) {
    return {
      ok: false,
      error: kind === 'card' ? 'Informe seu nome completo.' : 'Informe o nome da página.',
      field: 'name',
    };
  }
  if (name.length > 80) {
    return { ok: false, error: 'O nome deve ter no máximo 80 caracteres.', field: 'name' };
  }

  const job = kind === 'card' ? sanitizeSingleLine(obj.job, 80) : '';
  if (job.length > 80) {
    return { ok: false, error: 'O cargo deve ter no máximo 80 caracteres.', field: 'job' };
  }

  const company = kind === 'card' ? sanitizeSingleLine(obj.company, 80) : '';
  if (company.length > 80) {
    return { ok: false, error: 'A empresa deve ter no máximo 80 caracteres.', field: 'company' };
  }

  const desc = sanitizeMultiline(obj.desc, 500);
  if (desc.length > 500) {
    return {
      ok: false,
      error: 'A apresentação deve ter no máximo 500 caracteres.',
      field: 'desc',
    };
  }

  let phone = '';
  let email = '';
  let site = '';

  if (kind === 'card') {
    const rawPhone = typeof obj.phone === 'string' ? obj.phone.trim() : '';
    if (rawPhone) {
      const wa = buildWhatsAppLink(rawPhone, '');
      if (!wa.ok) {
        return { ok: false, error: wa.error, field: 'phone' };
      }
      phone = wa.digits;
    }

    const rawEmail = typeof obj.email === 'string' ? obj.email.trim() : '';
    if (rawEmail) {
      const parsed = EMAIL_SCHEMA.safeParse(rawEmail);
      if (!parsed.success) {
        return { ok: false, error: 'Informe um e-mail de contato válido.', field: 'email' };
      }
      email = parsed.data;
    }

    const rawSite = typeof obj.site === 'string' ? obj.site.trim() : '';
    if (rawSite) {
      const check = validateExternalUrl(rawSite);
      if (!check.ok) {
        return { ok: false, error: check.error, field: 'site' };
      }
      site = check.normalizedUrl;
    }
  }

  const rawLinks = Array.isArray(obj.links) ? obj.links : [];
  if (rawLinks.length > LIKIFY_QUOTAS.MAX_LINKS_PER_PROFILE) {
    return {
      ok: false,
      error: `Limite máximo de ${LIKIFY_QUOTAS.MAX_LINKS_PER_PROFILE} links por perfil.`,
      field: 'links',
    };
  }

  const links: ProfileLinkItem[] = [];
  for (let i = 0; i < rawLinks.length; i += 1) {
    const item = rawLinks[i];
    if (typeof item !== 'object' || item === null) {
      return { ok: false, error: `Link ${i + 1} inválido.`, field: 'links' };
    }
    const rec = item as Record<string, unknown>;
    const label = sanitizeSingleLine(rec.label, 80);
    const rawUrl = typeof rec.url === 'string' ? rec.url.trim() : '';
    if (!label && !rawUrl) continue; // ignore completely blank rows safely
    if (!label || label.length > 80) {
      return {
        ok: false,
        error: `Informe um título válido (até 80 caracteres) para o link ${i + 1}.`,
        field: 'links',
      };
    }
    const urlCheck = validateExternalUrl(rawUrl);
    if (!urlCheck.ok) {
      return {
        ok: false,
        error: `Link ${i + 1}: ${urlCheck.error}`,
        field: 'links',
      };
    }
    links.push({ label, url: urlCheck.normalizedUrl });
  }

  const rawFields = Array.isArray(obj.fields) ? obj.fields : [];
  if (rawFields.length > LIKIFY_QUOTAS.MAX_CUSTOM_FIELDS) {
    return {
      ok: false,
      error: `Limite máximo de ${LIKIFY_QUOTAS.MAX_CUSTOM_FIELDS} campos personalizados.`,
      field: 'fields',
    };
  }

  const fields: ProfileCustomField[] = [];
  for (let i = 0; i < rawFields.length; i += 1) {
    const item = rawFields[i];
    if (typeof item !== 'object' || item === null) {
      return { ok: false, error: `Campo personalizado ${i + 1} inválido.`, field: 'fields' };
    }
    const rec = item as Record<string, unknown>;
    const label = sanitizeSingleLine(rec.label, 80);
    const type: CustomFieldType =
      typeof rec.type === 'string' && (CUSTOM_FIELD_TYPES as readonly string[]).includes(rec.type)
        ? (rec.type as CustomFieldType)
        : 'text';
    const rawVal = typeof rec.value === 'string' ? rec.value.trim() : '';
    if (!label && !rawVal) continue;
    if (!label || label.length > 80) {
      return {
        ok: false,
        error: `Informe um nome válido (até 80 caracteres) para o campo ${i + 1}.`,
        field: 'fields',
      };
    }
    if (!rawVal || rawVal.length > 500) {
      return {
        ok: false,
        error: `Preencha o conteúdo (até 500 caracteres) do campo "${label}".`,
        field: 'fields',
      };
    }
    if (type === 'url') {
      const check = validateExternalUrl(rawVal);
      if (!check.ok) {
        return { ok: false, error: `Campo "${label}": ${check.error}`, field: 'fields' };
      }
      fields.push({ label, type, value: check.normalizedUrl });
    } else if (type === 'email') {
      const check = EMAIL_SCHEMA.safeParse(rawVal);
      if (!check.success) {
        return {
          ok: false,
          error: `Campo "${label}": informe um e-mail válido.`,
          field: 'fields',
        };
      }
      fields.push({ label, type, value: check.data });
    } else if (type === 'phone') {
      if (!/^\+?[\d ()-]{7,24}$/.test(rawVal)) {
        return {
          ok: false,
          error: `Campo "${label}": informe um telefone válido.`,
          field: 'fields',
        };
      }
      fields.push({ label, type, value: sanitizeSingleLine(rawVal, 32) });
    } else {
      fields.push({ label, type, value: sanitizeMultiline(rawVal, 500) });
    }
  }

  const rawPhotoId =
    typeof obj.photoAssetId === 'string' && obj.photoAssetId.trim() !== ''
      ? obj.photoAssetId.trim()
      : null;
  if (rawPhotoId !== null && !isUuid(rawPhotoId)) {
    return { ok: false, error: 'Referência de foto inválida.', field: 'photoAssetId' };
  }

  const rawCoverId =
    typeof obj.coverAssetId === 'string' && obj.coverAssetId.trim() !== ''
      ? obj.coverAssetId.trim()
      : null;
  if (rawCoverId !== null && !isUuid(rawCoverId)) {
    return { ok: false, error: 'Referência de capa inválida.', field: 'coverAssetId' };
  }

  const rawCoverPreset =
    typeof obj.coverPreset === 'string' && obj.coverPreset.trim() !== ''
      ? obj.coverPreset.trim()
      : null;
  if (rawCoverPreset !== null && !isValidCoverPreset(rawCoverPreset)) {
    return { ok: false, error: 'Modelo de capa inválido.', field: 'coverPreset' };
  }

  return {
    ok: true,
    data: {
      name,
      job,
      company,
      desc,
      phone,
      email,
      site,
      theme: normalizeTheme(obj.theme),
      layout: normalizeLayout(obj.layout),
      photoAssetId: rawPhotoId,
      coverAssetId: rawCoverId,
      coverPreset: rawCoverPreset,
      links,
      fields,
    },
  };
}

export function buildProfileCanonicalUrl(
  origin: string,
  kind: ProfileKind,
  publicId: string,
): string {
  const cleanOrigin = origin.replace(/\/+$/, '');
  const prefix = kind === 'card' ? '/c' : '/p';
  return `${cleanOrigin}${prefix}/${publicId}`;
}

export function buildMediaUrl(origin: string, assetId: string): string {
  const cleanOrigin = origin.replace(/\/+$/, '');
  return `${cleanOrigin}/m/${assetId}`;
}

export function buildCustomFieldHref(field: ProfileCustomField): string | null {
  if (field.type === 'url') {
    const check = validateExternalUrl(field.value);
    return check.ok ? check.normalizedUrl : null;
  }
  if (field.type === 'email') {
    return EMAIL_SCHEMA.safeParse(field.value).success ? `mailto:${field.value}` : null;
  }
  if (field.type === 'phone') {
    const cleaned = field.value.replace(/[^+\d]/g, '');
    return cleaned.length >= 7 ? `tel:${cleaned}` : null;
  }
  return null;
}

function escapeVCard(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/[\r\n]+/g, ' ')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .trim();
}

/**
 * Generates an RFC-safe vCard 3.0 exclusively from explicitly published card fields.
 * Strips CR/LF to prevent line injection and omits every empty field.
 */
export function generateProfileVCard(profile: ProfileData): string {
  const cleanName = profile.name.replace(/[\r\n]+/g, ' ').trim();
  const nameParts = cleanName.split(/\s+/);
  const familyName = nameParts.length > 1 ? (nameParts[nameParts.length - 1] ?? '') : '';
  const givenName =
    nameParts.length > 1 ? nameParts.slice(0, -1).join(' ') : (nameParts[0] ?? cleanName);

  const lines: string[] = [
    'BEGIN:VCARD',
    'VERSION:3.0',
    `FN:${escapeVCard(cleanName)}`,
    `N:${escapeVCard(familyName)};${escapeVCard(givenName)};;;`,
  ];

  if (profile.job.trim()) {
    lines.push(`TITLE:${escapeVCard(profile.job)}`);
  }
  if (profile.company.trim()) {
    lines.push(`ORG:${escapeVCard(profile.company)}`);
  }
  if (profile.phone.trim()) {
    const digits = profile.phone.replace(/\D/g, '');
    if (digits.length >= 8 && digits.length <= 15) {
      lines.push(`TEL;TYPE=CELL:+${digits}`);
    }
  }
  if (profile.email.trim()) {
    lines.push(`EMAIL:${escapeVCard(profile.email)}`);
  }
  if (profile.site.trim()) {
    const check = validateExternalUrl(profile.site);
    if (check.ok) {
      lines.push(`URL:${check.normalizedUrl}`);
    }
  }

  const noteParts: string[] = [];
  if (profile.desc.trim()) {
    noteParts.push(profile.desc.replace(/[\r\n]+/g, ' ').trim());
  }
  for (const field of profile.fields) {
    if (field.label.trim() && field.value.trim()) {
      noteParts.push(`${field.label.trim()}: ${field.value.replace(/[\r\n]+/g, ' ').trim()}`);
    }
  }
  if (noteParts.length > 0) {
    lines.push(`NOTE:${escapeVCard(noteParts.join(' | '))}`);
  }

  lines.push('END:VCARD');
  return `${lines.join('\r\n')}\r\n`;
}
