import type {
  ProfileCustomField,
  ProfileData,
  ProfileKind,
  ProfileLinkItem,
} from '../domain/profiles';

const KEY_PREFIX = 'likify_pending_profile_v1:';
const TTL_MS = 15 * 60 * 1000;

export interface StoredProfileDraft {
  readonly kind: ProfileKind;
  readonly data: ProfileData;
  readonly savedAt: number;
}

/**
 * Ephemeral text-only draft in sessionStorage (15-min TTL) across SSO redirects.
 * Never persists auth tokens or base64 image payloads.
 */
export function saveProfileDraft(kind: ProfileKind, data: ProfileData): void {
  try {
    const clean: StoredProfileDraft = {
      kind,
      data: {
        ...data,
        photoAssetId: null,
        coverAssetId: null,
      },
      savedAt: Date.now(),
    };
    window.sessionStorage.setItem(`${KEY_PREFIX}${kind}`, JSON.stringify(clean));
  } catch {
    // ignore storage errors
  }
}

export function loadProfileDraft(kind: ProfileKind): ProfileData | null {
  try {
    const raw = window.sessionStorage.getItem(`${KEY_PREFIX}${kind}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredProfileDraft>;
    if (
      typeof parsed.savedAt !== 'number' ||
      Date.now() - parsed.savedAt > TTL_MS ||
      !parsed.data
    ) {
      clearProfileDraft(kind);
      return null;
    }
    const d = parsed.data;
    return {
      name: typeof d.name === 'string' ? d.name.slice(0, 80) : '',
      job: typeof d.job === 'string' ? d.job.slice(0, 80) : '',
      company: typeof d.company === 'string' ? d.company.slice(0, 80) : '',
      desc: typeof d.desc === 'string' ? d.desc.slice(0, 500) : '',
      phone: typeof d.phone === 'string' ? d.phone.slice(0, 32) : '',
      email: typeof d.email === 'string' ? d.email.slice(0, 254) : '',
      site: typeof d.site === 'string' ? d.site.slice(0, 2048) : '',
      theme: d.theme === 'dark' || d.theme === 'mint' || d.theme === 'violet' ? d.theme : 'light',
      layout: d.layout === 'minimal' || d.layout === 'card3d' ? d.layout : 'classic',
      photoAssetId: null,
      coverAssetId: null,
      coverPreset: typeof d.coverPreset === 'string' ? d.coverPreset : null,
      links: Array.isArray(d.links) ? (d.links.slice(0, 20) as ProfileLinkItem[]) : [],
      fields: Array.isArray(d.fields) ? (d.fields.slice(0, 15) as ProfileCustomField[]) : [],
    };
  } catch {
    clearProfileDraft(kind);
    return null;
  }
}

export function clearProfileDraft(kind: ProfileKind): void {
  try {
    window.sessionStorage.removeItem(`${KEY_PREFIX}${kind}`);
  } catch {
    // ignore storage errors
  }
}
