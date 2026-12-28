import type { QrColorHex } from '../domain/qr';

const DRAFT_STORAGE_KEY = 'likify_pending_qr_draft_v1';
const DRAFT_TTL_MS = 15 * 60 * 1000; // 15 minutes

export type PendingDynamicType = 'url' | 'text' | 'whatsapp';

export interface PendingQrDraft {
  readonly name: string;
  readonly destType: PendingDynamicType;
  readonly url: string;
  readonly text: string;
  readonly phone: string;
  readonly message: string;
  readonly qrColor: QrColorHex;
  readonly savedAt: number;
}

/**
 * Ephemeral draft stored only in sessionStorage (15-min TTL) so a user can keep
 * their typed dynamic QR form across the Satortenet SSO redirect.
 * Never stores tokens, passwords, or session flags.
 */
export function savePendingQrDraft(draft: Omit<PendingQrDraft, 'savedAt'>): boolean {
  try {
    const payload: PendingQrDraft = {
      ...draft,
      savedAt: Date.now(),
    };
    window.sessionStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(payload));
    return true;
  } catch {
    return false;
  }
}

export function loadPendingQrDraft(): PendingQrDraft | null {
  try {
    const raw = window.sessionStorage.getItem(DRAFT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PendingQrDraft>;
    if (
      typeof parsed.savedAt !== 'number' ||
      Date.now() - parsed.savedAt > DRAFT_TTL_MS ||
      (parsed.destType !== 'url' && parsed.destType !== 'text' && parsed.destType !== 'whatsapp')
    ) {
      clearPendingQrDraft();
      return null;
    }
    return {
      name: typeof parsed.name === 'string' ? parsed.name.slice(0, 80) : '',
      destType: parsed.destType,
      url: typeof parsed.url === 'string' ? parsed.url.slice(0, 2048) : '',
      text: typeof parsed.text === 'string' ? parsed.text.slice(0, 2000) : '',
      phone: typeof parsed.phone === 'string' ? parsed.phone.slice(0, 32) : '',
      message: typeof parsed.message === 'string' ? parsed.message.slice(0, 1000) : '',
      qrColor:
        parsed.qrColor === '#141b2d' ||
        parsed.qrColor === '#4f46e5' ||
        parsed.qrColor === '#136c52' ||
        parsed.qrColor === '#803d24'
          ? parsed.qrColor
          : '#141b2d',
      savedAt: parsed.savedAt,
    };
  } catch {
    clearPendingQrDraft();
    return null;
  }
}

export function clearPendingQrDraft(): void {
  try {
    window.sessionStorage.removeItem(DRAFT_STORAGE_KEY);
  } catch {
    // ignore storage errors
  }
}
