// Only supplied values are enabled. Optional examples must not change runtime defaults.
const groups: { title: string; fields: [string, string, string][] }[] = [
  { title: 'Google Drive connection', fields: [
    ['GOOGLE_CLIENT_ID', 'Your Google OAuth client ID.', ''],
    ['GOOGLE_CLIENT_SECRET', 'Your Google OAuth client secret. Keep this private.', ''],
    ['GOOGLE_REFRESH_TOKEN', 'Your refresh token. Keep this private.', ''],
    ['GOOGLE_SERVICE_ACCOUNT', 'Service account JSON key, used instead of the three OAuth values above.', ''],
    ['DRIVE_SCOPE', 'Use "readonly" for browsing, or "drive" to allow admin uploads and changes.', 'readonly']
  ] },
  { title: 'Drives and folders', fields: [
    ['DRIVE_ID', 'Folder or shared drive ID. "root" means My Drive. DRIVES takes priority when set.', 'root'],
    ['DRIVES', 'Several drives: edit the id and name of each entry.', '[{"id":"root","name":"My Drive"}]'],
    ['ROOT_LABEL', 'Name shown for your drive, or the overview when using several drives.', 'My Drive'],
    ['SEARCH_ALL_DRIVES', 'Search subfolders too: "true" or "false".', 'false']
  ] },
  { title: 'Appearance', fields: [
    ['SITE_NAME', 'Your site name.', 'Amaterasu Index'],
    ['DEFAULT_THEME', 'Starting theme: "dark", "light", or "system".', 'dark'],
    ['SHOW_FILE_SIZE', 'Show file and folder sizes: "true" or "false".', 'true'],
    ['SHOW_MODIFIED', 'Show last modified dates: "true" or "false".', 'true'],
    ['SHOW_QUOTA', 'Show storage usage to visitors: "true" or "false".', 'true'],
    ['RENDER_README', 'Show a folder\'s README.md below its files: "true" or "false".', 'true'],
    ['RENDER_HEAD_MD', 'Show a folder\'s HEAD.md above its files: "true" or "false".', 'true'],
    ['HIDE_FOOTER', 'Hide the entire footer: "true" or "false".', 'false'],
    ['FOOTER_TEXT', 'Your name or company in the footer.', ''],
    ['FOOTER_LINK', 'Web address linked from the footer name.', ''],
    ['CONTACT_LINK', 'Contact web address or email.', ''],
    ['SHOW_CREDIT', 'Show the Powered by credit: "true" or "false".', 'true']
  ] },
  { title: 'Administrator', fields: [
    ['ADMIN_USERNAME', 'Username for administrator password sign-in.', 'admin'],
    ['ADMIN_PASSWORD', 'Administrator password. Keep this private. Leave blank to disable password sign-in.', '']
  ] },
  { title: 'Visitor access and Google sign-in', fields: [
    ['INDEX_PUBLIC', 'Use "false" to require visitor sign-in, or "true" for a public index.', 'true'],
    ['INDEX_USERS', 'Visitor usernames and passwords. Keep these private.', '[{"username":"viewer","password":"change-me"}]'],
    ['PROTECT_FILE_LINK', 'Require visitor sign-in for file links too: "true" or "false".', 'false'],
    ['SESSION_DAYS', 'Sign-in duration in days. "0" means 8 hours; maximum is "90".', '0'],
    ['GOOGLE_LOGIN', 'Enable Google visitor/admin sign-in: "true" or "false". Also set allowed accounts below.', 'false'],
    ['GOOGLE_LOGIN_USERS', 'Allowed visitor emails or @domains, separated by commas.', ''],
    ['ADMIN_EMAILS', 'Administrator Google emails, separated by commas.', ''],
    ['LOGIN_CLIENT_ID', 'Separate sign-in client ID, needed when connecting Drive with a service account.', ''],
    ['LOGIN_CLIENT_SECRET', 'Separate sign-in client secret. Keep this private.', '']
  ] },
  { title: 'Downloads and troubleshooting', fields: [
    ['DISABLE_VIDEO_DOWNLOAD', 'Hide video download buttons: "true" or "false". Playback still works.', 'false'],
    ['DISABLE_AUDIO_DOWNLOAD', 'Hide audio download buttons: "true" or "false". Playback still works.', 'false'],
    ['DOWNLOAD_ORIGIN', 'Optional second Worker address for downloads, starting with https://.', ''],
    ['DEBUG', 'Write error details to Cloudflare logs: "true" or "false".', 'false']
  ] },
  { title: 'Google Drive Index options', fields: [
    ['FOLDER_PASSWORDS', 'A .password file in a folder protects it and everything inside: "true" or "false".', 'false'],
    ['FILES_PAGE_SIZE', 'Items per page in a folder, 10 to 1000. More load as you scroll.', '100'],
    ['SEARCH_PAGE_SIZE', 'Search results per page, 10 to 1000.', '100'],
    ['LINK_EXPIRY_DAYS', 'Days a /download.aspx link keeps working, 1 to 365.', '7'],
    ['LINK_IP_LOCK', 'Download links only work from the IP address they were made for: "true" or "false".', 'false'],
    ['DISABLE_ANONYMOUS_DOWNLOAD', 'On a private index, download links also need a sign-in: "true" or "false".', 'false'],
    ['CORS_DOWNLOADS', 'Let other websites fetch files: "true" or "false".', 'false'],
    ['DIRECT_LINK_PROTECTION', 'File links only work when opened from this site: "true" or "false".', 'false'],
    ['BLOCKED_REGIONS', 'Two-letter country codes to refuse, separated by commas.', ''],
    ['BLOCKED_ASNS', 'Network (ASN) numbers to refuse, separated by commas.', '']
  ] }
];

function valueSource(key: string, value: string) {
  if (['DRIVES', 'INDEX_USERS', 'GOOGLE_SERVICE_ACCOUNT'].includes(key) && value) {
    // Keep JSON settings editable as normal objects while the Worker still receives strings.
    try { return 'JSON.stringify(' + JSON.stringify(JSON.parse(value), null, 2).replace(/\n/g, '\n  ') + ')'; }
    catch { /* Preserve a supplied string verbatim if it is not JSON. */ }
  }
  return JSON.stringify(value);
}

/** A readable JavaScript object with the exact same values as the generator settings. */
export function configSource(config: Record<string, string>): string {
  const lines = ['{'];
  const remaining = new Set(Object.keys(config));
  for (const group of groups) {
    lines.push('', '  // ' + group.title, '  // ' + '-'.repeat(group.title.length));
    for (const [key, help, example] of group.fields) {
      const enabled = Object.hasOwn(config, key);
      const entry = key + ': ' + valueSource(key, enabled ? config[key] : example) + ',';
      lines.push('  // ' + help, ...entry.split('\n').map(line => '  ' + (enabled ? '' : '// ') + line));
      remaining.delete(key);
    }
  }
  if (remaining.size) {
    lines.push('', '  // Additional settings');
    for (const key of remaining) lines.push('  ' + JSON.stringify(key) + ': ' + JSON.stringify(config[key]) + ',');
  }
  lines.push('}');
  return lines.join('\n');
}
