export type Lang = 'fr' | 'ar' | 'en';
export type ArticleStatus = 'draft' | 'published';
export interface ArticleTranslation {
  category: string;
  readTime: string;
  title: string;
  excerpt: string;
  imageAlt: string;
  intro: string;
  sections: { heading: string; paragraphs: string[] }[];
  keyPoints: string[];
}
export interface StoredArticle {
  id: string;
  expertiseId: string;
  image: string;
  status: ArticleStatus;
  createdAt: string;
  updatedAt: string;
  publishedAt: string | null;
  translations: { fr: ArticleTranslation; ar?: ArticleTranslation; en?: ArticleTranslation };
}
export type ArticleInput = Pick<StoredArticle, 'id' | 'expertiseId' | 'image' | 'status' | 'translations'>;
export type ReservationStatus = 'new' | 'contacted' | 'closed';
export type Urgency = 'normal' | '48h' | 'urgent';
export type NotificationStatus = 'disabled' | 'pending' | 'sending' | 'sent' | 'failed';
export interface ReservationInput {
  name: string;
  email: string;
  phone: string;
  domain: string;
  urgency: Urgency;
  message: string;
  lang: Lang;
  consent: boolean;
  website: string;
}
export interface Reservation extends Omit<ReservationInput, 'website' | 'consent'> {
  id: string;
  code: string;
  createdAt: string;
  updatedAt: string;
  consentAt: string;
  status: ReservationStatus;
  notification: { status: NotificationStatus; attempts: number; visitor: { status: NotificationStatus; attempts: number } };
}
export interface ReservationCreated { id: string; code: string; persisted: boolean }
/** Public tracking view: no message, no internal id, only progress information. */
export interface ReservationTracking { code: string; status: ReservationStatus; domain: string; urgency: Urgency; lang: Lang; createdAt: string; updatedAt: string; email: string }
/** Identity images the firm can replace from the admin. */
export type SiteImageKey = 'portraitHome' | 'portraitCabinet' | 'heroLibrary' | 'monogram';
export interface SiteImage { key: SiteImageKey; url: string; alt: string; updatedAt: string | null }
export type SiteImageMap = Record<SiteImageKey, SiteImage>;
export interface AdminUser { id: number; email: string }
export interface AuthState {
  authenticated: boolean;
  user: AdminUser | null;
  csrfToken: string | null;
  sessionToken?: string;
  /** `access` = identité déléguée à Cloudflare Access (Worker) : pas de mot de passe. */
  mode?: 'password' | 'access';
}
export interface ApiErrorBody {
  error: {
    code: string; message: string;
    /** Action à mener, fournie par l'API quand l'échec est une erreur de configuration. */
    hint?: string;
    fields?: Record<string, string>;
  };
}
