export type UrlValidationResult =
  | { readonly ok: true; readonly normalizedUrl: string }
  | { readonly ok: false; readonly error: string };

const MAX_URL_LENGTH = 2048;

function hasControlChars(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) {
      return true;
    }
  }
  return false;
}

function isPrivateOrReservedIpv4(hostname: string): boolean {
  const parts = hostname.split('.');
  if (parts.length !== 4) {
    return false;
  }
  const octets: number[] = [];
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) {
      return false;
    }
    const num = Number(part);
    if (num < 0 || num > 255) {
      return false;
    }
    octets.push(num);
  }
  const a = octets[0] ?? -1;
  const b = octets[1] ?? -1;

  // 0.0.0.0/8 (unspecified), 10.0.0.0/8, 127.0.0.0/8 (loopback)
  if (a === 0 || a === 10 || a === 127) {
    return true;
  }
  // 169.254.0.0/16 (link-local / cloud metadata)
  if (a === 169 && b === 254) {
    return true;
  }
  // 172.16.0.0/12
  if (a === 172 && b >= 16 && b <= 31) {
    return true;
  }
  // 192.168.0.0/16
  if (a === 192 && b === 168) {
    return true;
  }
  // 100.64.0.0/10 (CGNAT)
  if (a === 100 && b >= 64 && b <= 127) {
    return true;
  }
  return false;
}

function isPrivateOrReservedIpv6(hostname: string): boolean {
  const clean = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!clean.includes(':')) {
    return false;
  }
  if (clean === '::' || clean === '::1') {
    return true;
  }
  // IPv4-mapped IPv6 addresses, e.g., ::ffff:127.0.0.1
  if (clean.startsWith('::ffff:')) {
    const rest = clean.slice('::ffff:'.length);
    if (isPrivateOrReservedIpv4(rest)) {
      return true;
    }
    // Hex-encoded mapped IPv4 e.g. ::ffff:7f00:1
    if (/^[0-9a-f]{1,4}:[0-9a-f]{1,4}$/.test(rest)) {
      const firstGroup = rest.split(':')[0] ?? '0';
      const firstVal = parseInt(firstGroup, 16);
      const firstByte = (firstVal >> 8) & 0xff;
      const secondByte = firstVal & 0xff;
      if (
        firstByte === 0 ||
        firstByte === 10 ||
        firstByte === 127 ||
        (firstByte === 169 && secondByte === 254) ||
        (firstByte === 172 && secondByte >= 16 && secondByte <= 31) ||
        (firstByte === 192 && secondByte === 168) ||
        (firstByte === 100 && secondByte >= 64 && secondByte <= 127)
      ) {
        return true;
      }
    }
  }
  // Unique local fc00::/7 (fc.. or fd..)
  if (/^f[cd][0-9a-f]{0,2}:/.test(clean)) {
    return true;
  }
  // Link-local fe80::/10 (fe8., fe9., fea., feb.)
  if (/^fe[89ab][0-9a-f]{0,1}:/.test(clean)) {
    return true;
  }
  return false;
}

function isLikifyInternalLoop(url: URL): boolean {
  const host = url.hostname.toLowerCase();
  if (host !== 'likify.satortenet.com') {
    return false;
  }
  const path = url.pathname.toLowerCase();
  return (
    path === '/q' ||
    path.startsWith('/q/') ||
    path === '/api' ||
    path.startsWith('/api/') ||
    path === '/painel' ||
    path.startsWith('/painel/')
  );
}

/**
 * Validates and normalizes an external http/https URL.
 * Blocks dangerous schemes, embedded credentials, control characters,
 * private/loopback/reserved hosts (SSRF defense), and Likify self-loops.
 */
export function validateExternalUrl(raw: string): UrlValidationResult {
  if (typeof raw !== 'string') {
    return { ok: false, error: 'Informe um endereço válido.' };
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: false, error: 'Informe o endereço do site.' };
  }
  if (trimmed.length > MAX_URL_LENGTH) {
    return {
      ok: false,
      error: `O endereço excede o limite de ${MAX_URL_LENGTH} caracteres.`,
    };
  }
  if (hasControlChars(trimmed)) {
    return { ok: false, error: 'O endereço contém caracteres inválidos.' };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return {
      ok: false,
      error: 'Use uma URL completa iniciando com https:// ou http://.',
    };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return {
      ok: false,
      error: 'Apenas endereços http:// ou https:// são permitidos.',
    };
  }

  if (parsed.username !== '' || parsed.password !== '') {
    return {
      ok: false,
      error: 'Endereços com usuário ou senha embutidos não são permitidos.',
    };
  }

  const hostname = parsed.hostname.toLowerCase();
  if (!hostname) {
    return { ok: false, error: 'Informe um domínio válido.' };
  }

  if (
    hostname === 'localhost' ||
    hostname.endsWith('.localhost') ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal')
  ) {
    return {
      ok: false,
      error: 'Endereços locais ou internos não são permitidos.',
    };
  }

  if (isPrivateOrReservedIpv4(hostname) || isPrivateOrReservedIpv6(hostname)) {
    return {
      ok: false,
      error: 'Endereços de rede privada ou reservada não são permitidos.',
    };
  }

  if (!hostname.includes('.') && !hostname.includes(':')) {
    return { ok: false, error: 'Informe um domínio público válido (ex.: exemplo.com.br).' };
  }

  if (isLikifyInternalLoop(parsed)) {
    return {
      ok: false,
      error: 'Não é permitido apontar para rotas internas ou de redirecionamento do Likify.',
    };
  }

  return { ok: true, normalizedUrl: parsed.toString() };
}
