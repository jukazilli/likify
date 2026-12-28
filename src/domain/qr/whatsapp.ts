import { parsePhoneNumberFromString } from 'libphonenumber-js/min';

export const WHATSAPP_MAX_MESSAGE_LENGTH = 1000;

export type WhatsAppLinkResult =
  | {
      readonly ok: true;
      readonly digits: string;
      readonly formattedE164: string;
      readonly url: string;
    }
  | { readonly ok: false; readonly error: string };

/**
 * Validates an international phone number in E.164 format via libphonenumber-js
 * and builds a canonical wa.me link with an optional URL-encoded message.
 */
export function buildWhatsAppLink(rawPhone: string, rawMessage = ''): WhatsAppLinkResult {
  const digits = rawPhone.replace(/\D/g, '');
  if (!digits) {
    return {
      ok: false,
      error: 'Informe o número com DDI e DDD (ex.: 5547999990000).',
    };
  }
  if (digits.length < 8 || digits.length > 15) {
    return {
      ok: false,
      error: 'Use DDI, DDD e número válidos (entre 8 e 15 dígitos).',
    };
  }

  const parsed = parsePhoneNumberFromString(`+${digits}`);
  if (!parsed || !parsed.isValid()) {
    return {
      ok: false,
      error: 'Número de WhatsApp inválido. Confira DDI, DDD e quantidade de dígitos.',
    };
  }

  const message = rawMessage.trim();
  if (message.length > WHATSAPP_MAX_MESSAGE_LENGTH) {
    return {
      ok: false,
      error: `A mensagem deve ter no máximo ${WHATSAPP_MAX_MESSAGE_LENGTH} caracteres.`,
    };
  }

  const canonicalDigits = parsed.number.slice(1);
  const url = message
    ? `https://wa.me/${canonicalDigits}?text=${encodeURIComponent(message)}`
    : `https://wa.me/${canonicalDigits}`;

  return {
    ok: true,
    digits: canonicalDigits,
    formattedE164: parsed.number,
    url,
  };
}
