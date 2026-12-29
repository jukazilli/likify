export type ProfileKind = 'card' | 'bio';

export type ProfileTheme = 'light' | 'dark' | 'mint' | 'violet';

export type ProfileLayout = 'classic' | 'minimal' | 'card3d';

export type ProfileStatus = 'active' | 'paused' | 'suspended' | 'deleted';

export type CustomFieldType = 'text' | 'url' | 'phone' | 'email';

export type ModerationReason = 'phishing' | 'spam' | 'impersonation' | 'illegal' | 'other';

export const PROFILE_THEMES: readonly ProfileTheme[] = ['light', 'dark', 'mint', 'violet'];
export const PROFILE_LAYOUTS: readonly ProfileLayout[] = ['classic', 'minimal', 'card3d'];
export const CUSTOM_FIELD_TYPES: readonly CustomFieldType[] = ['text', 'url', 'phone', 'email'];
export const MODERATION_REASONS: readonly ModerationReason[] = [
  'phishing',
  'spam',
  'impersonation',
  'illegal',
  'other',
];

export interface ProfileLinkItem {
  readonly label: string;
  readonly url: string;
}

export interface ProfileCustomField {
  readonly label: string;
  readonly type: CustomFieldType;
  readonly value: string;
}

export interface ProfileData {
  readonly name: string;
  readonly job: string;
  readonly company: string;
  readonly desc: string;
  readonly phone: string;
  readonly email: string;
  readonly site: string;
  readonly theme: ProfileTheme;
  readonly layout: ProfileLayout;
  readonly photoAssetId: string | null;
  readonly coverAssetId: string | null;
  readonly coverPreset: string | null;
  readonly links: readonly ProfileLinkItem[];
  readonly fields: readonly ProfileCustomField[];
}

export interface ProfileView {
  readonly id: string;
  readonly publicId: string;
  readonly canonicalUrl: string;
  readonly kind: ProfileKind;
  readonly status: ProfileStatus;
  readonly version: number;
  readonly currentRevisionId: string;
  readonly data: ProfileData;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface ProfileRevisionView {
  readonly id: string;
  readonly profileId: string;
  readonly revNumber: number;
  readonly data: ProfileData;
  readonly createdAt: string;
}

export interface ProfileDetailView {
  readonly profile: ProfileView;
  readonly history: readonly ProfileRevisionView[];
}
