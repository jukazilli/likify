export { validateExternalUrl, type UrlValidationResult } from './urlPolicy';
export {
  buildWhatsAppLink,
  WHATSAPP_MAX_MESSAGE_LENGTH,
  type WhatsAppLinkResult,
} from './whatsapp';
export {
  buildQrPayload,
  measureUtf8Bytes,
  QR_DENSITY_WARNING_BYTES,
  QR_MAX_UTF8_BYTES_ECC_M,
  QR_STATIC_TYPES,
  WIFI_ENCRYPTIONS,
  type BuildQrPayloadResult,
  type EmailPayloadInput,
  type QrPayloadInput,
  type QrStaticType,
  type TextPayloadInput,
  type UrlPayloadInput,
  type VCardPayloadInput,
  type WhatsAppPayloadInput,
  type WifiEncryption,
  type WifiPayloadInput,
} from './payloads';
export {
  generateQrPngBuffer,
  generateQrPngDataUrl,
  generateQrSvg,
  QR_COLORS,
  QR_EXPORT_SIZES,
  QR_QUIET_ZONE_MODULES,
  type QrColorHex,
  type QrErrorCorrectionLevel,
  type QrExportSize,
  type QrPngOptions,
  type QrRenderOptions,
} from './generator';
