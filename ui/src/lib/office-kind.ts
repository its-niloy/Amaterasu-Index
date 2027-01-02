export type OfficeKind = 'word' | 'sheet' | 'slides';
const KINDS: [RegExp, RegExp, OfficeKind][] = [
  [/wordprocessingml\.document$|google-apps\.document$/, /\.docx$/i, 'word'],
  [/spreadsheetml\.sheet$|google-apps\.spreadsheet$/, /\.xls[xm]$/i, 'sheet'],
  [/presentationml\.(presentation|slideshow)$|google-apps\.presentation$/, /\.(pptx|ppsx)$/i, 'slides']
];
/** Whether the Office viewer can show a file. Google Docs, Sheets and Slides count too: they arrive as Office copies. */
export const officeKind = (file: { mimeType: string; name: string }) => KINDS.find(([mime, name]) => mime.test(file.mimeType) || name.test(file.name))?.[2] ?? null;
