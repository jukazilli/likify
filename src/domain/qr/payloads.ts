import { parsePhoneNumberFromString } from 'libphonenumber-js/min';
import { z } from 'zod';
import { validateExternalUrl } from './urlPolicy';
import { buildWhatsAppLink, WHATSAPP_MAX_MESSAGE_LENGTH } from './whatsapp';

export const QR_STATIC_TYPES = ['url', 'text', 'whatsapp', 'email', 'wifi', 'vcard'] as const;
export type QrStaticType = (typeof QR_STATIC_TYPES)[number];

export const WIFI_ENCRYPTIONS = ['WPA', 'WEP', 'nopass'] as const;
export type WifiEncryption = (typeof WIFI_ENCRYPTIONS)[number];

/** Maximum UTF-8 byte capacity for QR Code Version 40 with ECC level M (byte mode). */
export const QR_MAX_UTF8_BYTES_ECC_M = 2331;

/** Threshold above which modules become dense and printing requires larger size. */
export const QR_DENSITY_WARNING_BYTES = 500;

const EMAIL_SCHEMA = z.string().trim().email().max(254);

export interface UrlPayloadInput {
  readonly type: 'url';
  readonly url: string;
}

export interface TextPayloadInput {
  readonly type: 'text';
  readonly text: string;
}

export interface WhatsAppPayloadInput {
  readonly type: 'whatsapp';
  readonly phone: string;
  readonly message?: string;
}

export interface EmailPayloadInput {
  readonly type: 'email';
  readonly email: string;
  readonly subject?: string;
  readonly body?: string;
}

export interface WifiPayloadInput {
  readonly type: 'wifi';
  readonly ssid: string;
  readonly password?: string;
  readonly encryption: WifiEncryption;
  readonly hidden?: boolean;
}

export interface VCardPayloadInput {
  readonly type: 'vcard';
  readonly fullName: string;
  readonly organization?: string;
  readonly title?: string;
  readonly phone?: string;
  readonly email?: string;
  readonly website?: string;
  readonly note?: string;
}

export type QrPayloadInput =
  | UrlPayloadInput
  | TextPayloadInput
  | WhatsAppPayloadInput
  | EmailPayloadInput
  | WifiPayloadInput
  | VCardPayloadInput;

export type BuildQrPayloadResult =
  | {
      readonly ok: true;
      readonly payload: string;
      readonly byteLength: number;
      readonly densityWarning: boolean;
      readonly containsPublicSensitiveData: boolean;
    }
  | {
      readonly ok: false;
      readonly error: string;
      readonly field?: string;
    };

export function measureUtf8Bytes(value: string): number {
  return new TextEncoder().encode(value).length;
}

function escapeWifiField(value: string): string {
  return value.replace(/([\\;,:"])/g, '\\$1');
}

function sanitizeSingleLine(value: string): string {
  return value.replace(/[\r\n]+/g, ' ').trim();
}

function escapeVCardValue(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/[\r\n]+/g, '\\n')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,');
}

function finalizePayload(
  payload: string,
  containsPublicSensitiveData: boolean,
): BuildQrPayloadResult {
  const byteLength = measureUtf8Bytes(payload);
  if (byteLength > QR_MAX_UTF8_BYTES_ECC_M) {
    return {
      ok: false,
      error: `O conteúdo tem ${byteLength} bytes e excede o limite técnico de ${QR_MAX_UTF8_BYTES_ECC_M} bytes para QR Code com correção de erro M.`,
    };
  }
  return {
    ok: true,
    payload,
    byteLength,
    densityWarning: byteLength > QR_DENSITY_WARNING_BYTES,
    containsPublicSensitiveData,
  };
}

export function buildQrPayload(input: QrPayloadInput): BuildQrPayloadResult {
  switch (input.type) {
    case 'url': {
      const urlResult = validateExternalUrl(input.url);
      if (!urlResult.ok) {
        return { ok: false, error: urlResult.error, field: 'url' };
      }
      return finalizePayload(urlResult.normalizedUrl, false);
    }

    case 'text': {
      const text = input.text.trim();
      if (!text) {
        return { ok: false, error: 'Escreva a mensagem de texto.', field: 'text' };
      }
      if (text.length > 2000) {
        return {
          ok: false,
          error: 'A mensagem deve ter no máximo 2.000 caracteres.',
          field: 'text',
        };
      }
      return finalizePayload(text, false);
    }

    case 'whatsapp': {
      const waResult = buildWhatsAppLink(input.phone, input.message ?? '');
      if (!waResult.ok) {
        return { ok: false, error: waResult.error, field: 'phone' };
      }
      return finalizePayload(waResult.url, false);
    }

    case 'email': {
      const parsedEmail = EMAIL_SCHEMA.safeParse(input.email);
      if (!parsedEmail.success) {
        return { ok: false, error: 'Informe um e-mail válido.', field: 'email' };
      }
      const subject = sanitizeSingleLine(input.subject ?? '');
      const body = (input.body ?? '').trim();
      if (subject.length > 160) {
        return {
          ok: false,
          error: 'O assunto deve ter no máximo 160 caracteres.',
          field: 'subject',
        };
      }
      if (body.length > WHATSAPP_MAX_MESSAGE_LENGTH) {
        return {
          ok: false,
          error: `A mensagem deve ter no máximo ${WHATSAPP_MAX_MESSAGE_LENGTH} caracteres.`,
          field: 'body',
        };
      }
      const params: string[] = [];
      if (subject) {
        params.push(`subject=${encodeURIComponent(subject)}`);
      }
      if (body) {
        params.push(`body=${encodeURIComponent(body)}`);
      }
      const query = params.length > 0 ? `?${params.join('&')}` : '';
      return finalizePayload(`mailto:${parsedEmail.data}${query}`, false);
    }

    case 'wifi': {
      const ssid = sanitizeSingleLine(input.ssid);
      if (!ssid) {
        return { ok: false, error: 'Informe o nome da rede Wi-Fi (SSID).', field: 'ssid' };
      }
      if (ssid.length > 64) {
        return {
          ok: false,
          error: 'O nome da rede deve ter no máximo 64 caracteres.',
          field: 'ssid',
        };
      }
      const encryption = WIFI_ENCRYPTIONS.includes(input.encryption) ? input.encryption : 'WPA';
      const password = input.password ?? '';
      if (encryption !== 'nopass' && password.length === 0) {
        return {
          ok: false,
          error: 'Informe a senha da rede ou selecione "Sem senha".',
          field: 'password',
        };
      }
      if (password.length > 128) {
        return {
          ok: false,
          error: 'A senha deve ter no máximo 128 caracteres.',
          field: 'password',
        };
      }
      const hiddenFlag = input.hidden ? 'H:true;' : '';
      const passPart = encryption === 'nopass' ? '' : `P:${escapeWifiField(password)};`;
      const payload = `WIFI:T:${encryption};S:${escapeWifiField(ssid)};${passPart}${hiddenFlag};`;
      return finalizePayload(payload, true);
    }

    case 'vcard': {
      const fullName = sanitizeSingleLine(input.fullName);
      if (!fullName) {
        return { ok: false, error: 'Informe o nome completo do contato.', field: 'fullName' };
      }
      if (fullName.length > 120) {
        return {
          ok: false,
          error: 'O nome completo deve ter no máximo 120 caracteres.',
          field: 'fullName',
        };
      }

      const lines: string[] = ['BEGIN:VCARD', 'VERSION:3.0', `FN:${escapeVCardValue(fullName)}`];

      const nameParts = fullName.split(/\s+/);
      const familyName = nameParts.length > 1 ? (nameParts[nameParts.length - 1] ?? '') : '';
      const givenName =
        nameParts.length > 1 ? nameParts.slice(0, -1).join(' ') : (nameParts[0] ?? fullName);
      lines.push(`N:${escapeVCardValue(familyName)};${escapeVCardValue(givenName)};;;`);

      const org = sanitizeSingleLine(input.organization ?? '');
      if (org) {
        if (org.length > 120) {
          return {
            ok: false,
            error: 'A empresa deve ter no máximo 120 caracteres.',
            field: 'organization',
          };
        }
        lines.push(`ORG:${escapeVCardValue(org)}`);
      }

      const title = sanitizeSingleLine(input.title ?? '');
      if (title) {
        if (title.length > 120) {
          return {
            ok: false,
            error: 'O cargo deve ter no máximo 120 caracteres.',
            field: 'title',
          };
        }
        lines.push(`TITLE:${escapeVCardValue(title)}`);
      }

      const rawPhone = (input.phone ?? '').trim();
      if (rawPhone) {
        const digits = rawPhone.replace(/\D/g, '');
        if (digits.length < 8 || digits.length > 15) {
          return {
            ok: false,
            error: 'Informe um telefone válido com DDI e DDD.',
            field: 'phone',
          };
        }
        const parsedPhone = parsePhoneNumberFromString(`+${digits}`);
        if (!parsedPhone || !parsedPhone.isValid()) {
          return {
            ok: false,
            error: 'Telefone inválido. Inclua código do país e DDD (ex.: +5547999990000).',
            field: 'phone',
          };
        }
        lines.push(`TEL;TYPE=CELL:${parsedPhone.number}`);
      }

      const rawEmail = (input.email ?? '').trim();
      if (rawEmail) {
        const parsedEmail = EMAIL_SCHEMA.safeParse(rawEmail);
        if (!parsedEmail.success) {
          return { ok: false, error: 'Informe um e-mail de contato válido.', field: 'email' };
        }
        lines.push(`EMAIL:${parsedEmail.data}`);
      }

      const rawWebsite = (input.website ?? '').trim();
      if (rawWebsite) {
        const urlCheck = validateExternalUrl(rawWebsite);
        if (!urlCheck.ok) {
          return { ok: false, error: urlCheck.error, field: 'website' };
        }
        lines.push(`URL:${urlCheck.normalizedUrl}`);
      }

      const note = (input.note ?? '').trim();
      if (note) {
        if (note.length > 300) {
          return {
            ok: false,
            error: 'A observação deve ter no máximo 300 caracteres.',
            field: 'note',
          };
        }
        lines.push(`NOTE:${escapeVCardValue(note)}`);
      }

      lines.push('END:VCARD');
      return finalizePayload(lines.join('\r\n'), true);
    }
  }
}
