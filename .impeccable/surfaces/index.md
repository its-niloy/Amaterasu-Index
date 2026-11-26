# Amaterasu Index surface direction

seed: none (pinned)

## THESIS

Make file browsing and administrator work feel native to Amaterasu through the supplied tokens, material, type and original identity.

## OWN-WORLD

The exact actual upstream Amaterasu source and the user's pinned layout are visual authority. The original Blackflare logo and favicon, dark-default monochrome system and always-dark navigation remain binding. No exploration or direction-card choice is pending.

## STORY

The work moves from finding a file or folder, to previewing or sharing it, to permitted administrator management. Layout follows these concrete tasks, with real state and inline recovery.

## FIRST VIEWPORT

Desktop exposes the inked rail, breadcrumb/search/theme bar, current folder heading, useful summaries and explorer controls. The sidebar footer now uses the requested authentication card: sign-in when signed out, or session details and sign-out when signed in. The top bar contains a file-search input and submit action. Ctrl+F focuses and selects that input. Authentication and file search are user-approved adaptations of the supplied shell.

## FORM

Use the original luminous gradients, inset controls, Mona Sans and shared rounded geometry. Keep the explorer dense and readable. Preserve the 60rem navigation strip, 40rem dialog sheets, Ctrl+F file-search focus and touch targets.

## Authority

The user pinned the Amaterasu design system and explorer composition. This is an implementation record for code-led Operate screens; no visual identity exploration or comp is pending. [DESIGN.md](../../DESIGN.md) owns the shared visual system, [PRODUCT.md](../../PRODUCT.md) owns product context, and the supplied upstream references preserve provenance. Use the exact original Amaterasu Blackflare logo and original favicon assets.

## Shared frame

Every route uses Shell. Desktop has the always-dark left rail, sticky breadcrumb/file-search/theme bar and flexible work area. Sidebar destinations are Files, conditional administrator Uploads, and administrator session/sign-in. The selected link owns its lit fill without an animated geometry overlay. The sidebar footer shows real quota state and the requested authentication card. Its signed-out state offers sign-in; its signed-in state exposes the session and sign-out. The top-bar search combobox shows immediate loaded-folder suggestions, debounces Drive queries by 160ms, and caches matches for 30 seconds. Arrows select a result; Enter opens it or the full scoped Search page. Ctrl+F focuses and selects the search input. Use file-search copy consistently. At 60rem the rail becomes a horizontal nav strip; at 40rem dialogs become bottom sheets. Do not copy the upstream signed-tool navigation or FastAPI/Jinja entrypoint assumptions.

## Explorer: / and folder paths

Lead with the current folder name and short task copy. Administrators get New folder and the primary Upload files action. Follow with compact real-data summaries for loaded item count, bounded folder-size estimate and Drive storage. Use an unavailable state when data is absent; a paginated count carries a plus indicator.

The explorer panel owns parent navigation, refresh, selection, sorting, list/grid switch, file rows, pagination and link-list export. Every visitor receives checkboxes, select-all, clear, separate selected-file downloads, copy-selected-links and save-selected-links in browsing and search. Selection mode replaces the standard explorer toolbar, rather than adding a panel. Administrators additionally receive rename, move and trash when allowed. Selected rows gain a quiet wash without outline strokes. The shared native-semantic Checkbox uses an inset squircle and Lucide check/minus marks. On phones, use compact divided rows with a checkbox, file identity/size and a single ellipsis menu. Keep file names and actions usable before secondary metadata.

## Search: /search

The top-bar file-search form leads here with the entered query and current folder scope. Show the search field and filters with that scope visible. Use the shared FileList for actual results. Distinguish not-yet-searched, loading, no results and request failure. Expose relevant API error text inline and allow recovery.

## Preview: /preview/:id

Lead with the real file name and file actions. Use a generous preview area beside a metadata/actions panel where space allows; collapse on narrow screens. Choose the preview for the actual MIME type: media player, image, PDF/document, sanitized Markdown/text or an explicit unsupported state. Contain wide content and long identifiers. Offer download or Workspace export when available.

## Uploads: /uploads

Administrator work is anchored to a visible destination folder. Provide file/folder selection and drag-and-drop, then a queue of real jobs with progress, state and appropriate retry/cancel controls. Keep failed-job messages inline. Quota, progress and completed bytes must use actual returned or measured data.

## Administrator sign-in: /login

Use the shared shell and original brand mark. The footer authentication card links into this flow and reflects the current session. Place a compact sign-in panel in the work area. Keep labels, busy state, inline authentication errors and clear submit behavior. Session management uses the same primitives.

## State and implementation contract

Use Svelte 5 runes and snippet composition already present in ui/src/ui. Pages compose token-driven shared styles; page-only CSS is reserved for their own layout. Index uses native text fields, the ported Amaterasu Select and shared feedback classes. Floating menus adapt to the visible viewport; touch controls are at least 44px and phone text fields use 16px text. Focus uses lifted surfaces and diffused monochrome light instead of hard white strokes; forced-colors mode keeps the system focus outline. Errors use feedback with data-tone="danger"; success alone may use transient confirmation toasts. Dialogs preserve native focus handling, accessible names, Escape dismissal and focus return.

This record is based on source inspection. Browser layout, contrast, keyboard paths and live Drive behavior require their own verification; this file does not claim they have passed.
