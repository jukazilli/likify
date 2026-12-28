import type { QrColorHex } from '../qr';

export const LIKIFY_QUOTAS = {
  MAX_DYNAMIC_LINKS: 3,
  MAX_CARDS: 1,
  MAX_BIOS: 1,
  MAX_LINKS_PER_PROFILE: 20,
  MAX_CUSTOM_FIELDS: 15,
  MAX_REVISIONS_DISPLAY: 20,
  MAX_HISTORY_DAYS: 90,
} as const;

export interface AuthUser {
  readonly id: string;
  readonly email: string;
  readonly emailVerified: boolean;
  readonly displayName: string;
}

export type DynamicLinkStatus = 'active' | 'paused' | 'suspended' | 'deleted';

export type DynamicDestinationType = 'url' | 'text' | 'whatsapp' | 'card' | 'bio';

export type DynamicDestination =
  | { readonly type: 'url'; readonly url: string }
  | { readonly type: 'text'; readonly text: string }
  | {
      readonly type: 'whatsapp';
      readonly phone: string;
      readonly message: string;
      readonly url: string;
    }
  | { readonly type: 'card'; readonly profileId: string }
  | { readonly type: 'bio'; readonly profileId: string };

export interface LinkRevisionView {
  readonly id: string;
  readonly linkId: string;
  readonly revNumber: number;
  readonly destination: DynamicDestination;
  readonly createdAt: string;
}

export interface DynamicLinkView {
  readonly id: string;
  readonly publicId: string;
  readonly canonicalUrl: string;
  readonly name: string;
  readonly status: DynamicLinkStatus;
  readonly version: number;
  readonly qrColor: QrColorHex;
  readonly currentRevisionId: string;
  readonly destination: DynamicDestination;
  readonly totalHits: number;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface DynamicLinkDetailView {
  readonly link: DynamicLinkView;
  readonly history: readonly LinkRevisionView[];
}

export interface LinkSummaryQuota {
  readonly used: number;
  readonly max: number;
}
