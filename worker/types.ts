import type { DriveClient } from './services/drive-client';
export type { DriveFile, DriveListResponse, DriveAboutResponse } from '../shared/types';
export interface Env extends Omit<Cloudflare.Env, 'DRIVE_ID' | 'DRIVE_SCOPE' | 'SITE_NAME' | 'ROOT_LABEL' | 'GOOGLE_CLIENT_ID' | 'GOOGLE_CLIENT_SECRET' | 'GOOGLE_REFRESH_TOKEN' | 'ADMIN_USERNAME' | 'ADMIN_PASSWORD' | 'INDEX_PUBLIC' | 'INDEX_USERNAME' | 'INDEX_PASSWORD' | 'PROTECT_FILE_LINK'> {
  DRIVE_ID: string;
  DRIVE_SCOPE: string;
  SITE_NAME: string;
  ROOT_LABEL: string;
  GOOGLE_CLIENT_ID: string;
  GOOGLE_CLIENT_SECRET: string;
  GOOGLE_REFRESH_TOKEN: string;
  ADMIN_USERNAME?: string;
  ADMIN_PASSWORD?: string;
  INDEX_PUBLIC?: string;
  INDEX_USERNAME?: string;
  INDEX_PASSWORD?: string;
  PROTECT_FILE_LINK?: string;
  /** Service account JSON key, used instead of the OAuth refresh token when set. */
  GOOGLE_SERVICE_ACCOUNT?: string;
  /** JSON array of { id, name } to show several drives or folders at the top level. */
  DRIVES?: string;
  SEARCH_ALL_DRIVES?: string;
  /** JSON array of { username, password } viewer accounts. */
  INDEX_USERS?: string;
  SESSION_DAYS?: string;
  GOOGLE_LOGIN?: string;
  GOOGLE_LOGIN_USERS?: string;
  ADMIN_EMAILS?: string;
  LOGIN_CLIENT_ID?: string;
  LOGIN_CLIENT_SECRET?: string;
  DOWNLOAD_ORIGIN?: string;
  DEFAULT_THEME?: string;
  THEME_ACCENT?: string;
  SHOW_FILE_SIZE?: string;
  SHOW_MODIFIED?: string;
  SHOW_QUOTA?: string;
  RENDER_README?: string;
  DISABLE_VIDEO_DOWNLOAD?: string;
  DISABLE_AUDIO_DOWNLOAD?: string;
  HIDE_FOOTER?: string;
  FOOTER_TEXT?: string;
  FOOTER_LINK?: string;
  CONTACT_LINK?: string;
  SHOW_CREDIT?: string;
  DEBUG?: string;
}
export type AppEnv = { Bindings: Env; Variables: { drive: DriveClient; admin: boolean; viewer: string } };
