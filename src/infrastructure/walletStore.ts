import type { ProfileLayout, ProfileTheme, ProfileView } from '../domain/profiles';

const SAVED_CARDS_KEY = 'likify_wallet_saved_v1';
const MY_CARD_CACHE_KEY = 'likify_wallet_my_card_v1';

export interface SavedWalletCard {
  readonly publicId: string;
  readonly name: string;
  readonly job: string;
  readonly company: string;
  readonly phone: string;
  readonly email: string;
  readonly theme: ProfileTheme;
  readonly layout: ProfileLayout;
  readonly coverPreset: string;
  readonly url: string;
  readonly savedAt: string;
}

export interface CachedOwnCard {
  readonly publicId: string;
  readonly canonicalUrl: string;
  readonly name: string;
  readonly job: string;
  readonly company: string;
  readonly desc: string;
  readonly phone: string;
  readonly email: string;
  readonly site: string;
  readonly theme: ProfileTheme;
  readonly layout: ProfileLayout;
  readonly coverPreset: string | null;
  readonly updatedAt: string;
}

export function loadSavedWalletCards(): SavedWalletCard[] {
  try {
    const raw = window.localStorage.getItem(SAVED_CARDS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is SavedWalletCard =>
        typeof item === 'object' &&
        item !== null &&
        typeof (item as SavedWalletCard).publicId === 'string' &&
        typeof (item as SavedWalletCard).name === 'string' &&
        typeof (item as SavedWalletCard).url === 'string',
    );
  } catch {
    return [];
  }
}

export function removeSavedWalletCard(publicId: string): SavedWalletCard[] {
  const next = loadSavedWalletCards().filter((item) => item.publicId !== publicId);
  try {
    window.localStorage.setItem(SAVED_CARDS_KEY, JSON.stringify(next));
  } catch {
    // ignore storage quota errors
  }
  return next;
}

export function cacheOwnWalletCard(profile: ProfileView): CachedOwnCard {
  const entry: CachedOwnCard = {
    publicId: profile.publicId,
    canonicalUrl: profile.canonicalUrl,
    name: profile.data.name,
    job: profile.data.job,
    company: profile.data.company,
    desc: profile.data.desc,
    phone: profile.data.phone,
    email: profile.data.email,
    site: profile.data.site,
    theme: profile.data.theme,
    layout: profile.data.layout,
    coverPreset: profile.data.coverPreset ?? null,
    updatedAt: profile.updatedAt,
  };
  try {
    window.localStorage.setItem(MY_CARD_CACHE_KEY, JSON.stringify(entry));
  } catch {
    // ignore storage errors
  }
  return entry;
}

export function loadCachedOwnWalletCard(): CachedOwnCard | null {
  try {
    const raw = window.localStorage.getItem(MY_CARD_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CachedOwnCard>;
    if (
      typeof parsed.publicId !== 'string' ||
      typeof parsed.canonicalUrl !== 'string' ||
      typeof parsed.name !== 'string'
    ) {
      return null;
    }
    return parsed as CachedOwnCard;
  } catch {
    return null;
  }
}
