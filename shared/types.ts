export const FOLDER_MIME = 'application/vnd.google-apps.folder';
export const CHUNK_UNIT = 256 * 1024;
export const START_CHUNK = 32 * 1024 * 1024;
export const MAX_CHUNK = 95 * 1024 * 1024;
export interface DriveFile {
  id: string;
  name: string;
  mimeType: string;
  parents?: string[];
  size?: string;
  folderSize?: number | null;
  modifiedTime?: string;
  createdTime?: string;
  md5Checksum?: string;
  trashed?: boolean;
  /** False for an item that is only in the trash because its folder is. */
  explicitlyTrashed?: boolean;
  /** Notes this index keeps on a file in Google Drive. Only its own OAuth client can read them. */
  appProperties?: Record<string, string | null>;
  /** On the Trash page: it was deleted through the index, so "Empty trash" may delete it for good. */
  deletedHere?: boolean;
  driveId?: string;
  thumbnailLink?: string;
  /** Signed link on the separate download domain, when one is configured. */
  downloadUrl?: string;
  /** Google Drive Index address inside its drive, e.g. `/Folder/file.ext` (when known), and the drive's index. */
  path?: string;
  drive?: number;
  /** Another item in the same folder has this name, so links carry `?id=` to open the right one. */
  duplicate?: boolean;
  /** Set on a Drive shortcut: the item it opens. `id` stays the shortcut's own, so renaming or trashing never touches that item. */
  targetId?: string;
  shortcutDetails?: { targetId: string; targetMimeType?: string };
  capabilities?: { canDownload?: boolean; canRename?: boolean; canTrash?: boolean; canDelete?: boolean; canMoveItemWithinDrive?: boolean };
}
/** `incomplete`: the drive has more folders than one request can look through. */
export interface DriveListResponse { files: DriveFile[]; nextPageToken?: string; incomplete?: boolean }
export interface DriveAboutResponse { storageQuota: { limit?: string; usage?: string; usageInDrive?: string; usageInDriveTrash?: string } }
/** `duplicate`: another folder at this level has the same name, so links carry its ID. */
export interface Breadcrumb { name: string; path: string; id: string; duplicate?: boolean }
export interface Listing extends DriveListResponse { folder: DriveFile; breadcrumbs: Breadcrumb[]; path: string; drive: number; totalSize: number | null; /** Shortcuts there was no time to check. Opening the folder again continues. */ uncheckedShortcuts?: number }
export interface DisplayConfig { theme: 'dark' | 'light' | 'system'; accent: string; hue: number; tint: number; showSizes: boolean; showModified: boolean; showQuota: boolean; renderReadme: boolean; renderHead: boolean; videoDownload: boolean; audioDownload: boolean }
export interface FooterConfig { hidden: boolean; text: string; link: string; contact: string; credit: boolean }
export interface PublicConfig {
  siteName: string; rootLabel: string; public: boolean; readOnly: boolean; admin: boolean; adminEnabled: boolean; adminPassword: boolean; version: string;
  viewer: string | null; signInRequired: boolean; signIn: { password: boolean; google: boolean; adminGoogle: boolean };
  multiDrive: boolean; searchAll: boolean; drives: { name: string }[]; folderPasswords: boolean; pageSize: number; display: DisplayConfig; footer: FooterConfig;
}
/** `source` and `whole` belong to an upload from a link: where to read, and whether that site can only send the whole file. */
export interface UploadSession { token: string; chunkSize: number; maxChunk: number; total: number; source?: string; whole?: boolean; name?: string }
export interface UploadProgress { done: boolean; committed: number; file?: DriveFile }
/** Most folders one Drive query covers in a storage scan. */
export const SCAN_FOLDERS = 50;
/** Folders a storage scan still has to read. `more`: the rest of a page that was already started. */
export interface ScanCursor { token: string; folders: number; more: boolean }
export interface ScanPage { root?: { id: string; name: string; path: string }; files: DriveFile[]; next: ScanCursor[] }
export interface SharedItem { locked: boolean; expires: number; file?: DriveFile }
export interface SharedListing extends DriveListResponse { breadcrumbs: { id: string; name: string }[] }
export type ActivityAction = 'sign-in' | 'sign-in-failed' | 'error' | 'download' | 'upload' | 'folder' | 'rename' | 'move' | 'copy' | 'trash' | 'restore' | 'erase' | 'guest-link';
/** `who` is empty when nobody was signed in. `detail` depends on the action: the old name, the target folder, how someone signed in. */
export interface ActivityEntry { id: number; at: number; who: string; action: ActivityAction; item: string; itemId: string; detail: string }
export type ActivityRole = 'admin' | 'visitor' | 'guest';
/** The last 24 hours by kind of person and action. `size` adds up the full size of each file. */
export interface ActivitySummary { saved: number; rows: { role: ActivityRole; action: ActivityAction; count: number; size: number }[] }
export interface ActivityPage { summary?: ActivitySummary; /** False until a database is connected. */ enabled: boolean; entries: ActivityEntry[]; next?: number }
export interface MutationResult { id: string; ok: boolean; error?: string; status?: number }
