<script lang="ts" module>
  import Minus from '@lucide/svelte/icons/minus';
  import Link from '@lucide/svelte/icons/link';
  import More from '@lucide/svelte/icons/ellipsis';
  import Folder from '@lucide/svelte/icons/folder';
  import File from '@lucide/svelte/icons/file';
  import Search from '@lucide/svelte/icons/search';
  import Upload from '@lucide/svelte/icons/upload';
  import Download from '@lucide/svelte/icons/download';
  import Shield from '@lucide/svelte/icons/shield';
  import Sun from '@lucide/svelte/icons/sun';
  import Moon from '@lucide/svelte/icons/moon';
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import ChevronDown from '@lucide/svelte/icons/chevron-down';
  import ArrowLeft from '@lucide/svelte/icons/arrow-left';
  import Plus from '@lucide/svelte/icons/plus';
  import X from '@lucide/svelte/icons/x';
  import Check from '@lucide/svelte/icons/check';
  import Copy from '@lucide/svelte/icons/copy';
  import Trash from '@lucide/svelte/icons/trash-2';
  import Pencil from '@lucide/svelte/icons/pencil';
  import Move from '@lucide/svelte/icons/folder-input';
  import Grid from '@lucide/svelte/icons/layout-grid';
  import List from '@lucide/svelte/icons/list';
  import Image from '@lucide/svelte/icons/image';
  import Film from '@lucide/svelte/icons/film';
  import Music from '@lucide/svelte/icons/music-2';
  import Code from '@lucide/svelte/icons/file-code-2';
  import Eye from '@lucide/svelte/icons/eye';
  import Alert from '@lucide/svelte/icons/circle-alert';
  import Drive from '@lucide/svelte/icons/hard-drive';
  import Command from '@lucide/svelte/icons/command';
  import Pause from '@lucide/svelte/icons/pause';
  import Play from '@lucide/svelte/icons/play';
  import Refresh from '@lucide/svelte/icons/refresh-cw';
  import Logout from '@lucide/svelte/icons/log-out';
  export const icons = { minus: Minus, link: Link, more: More, folder: Folder, file: File, search: Search, upload: Upload, download: Download, shield: Shield, sun: Sun, moon: Moon, chevron: ChevronRight, 'chevron-down': ChevronDown, back: ArrowLeft, plus: Plus, x: X, check: Check, copy: Copy, trash: Trash, pencil: Pencil, move: Move, grid: Grid, list: List, image: Image, film: Film, music: Music, code: Code, eye: Eye, alert: Alert, drive: Drive, command: Command, pause: Pause, play: Play, refresh: Refresh, logout: Logout };
  export type IconName = keyof typeof icons;
  export function fileIcon(mime: string, name = ''): IconName { return mime.endsWith('.folder') ? 'folder' : mime.startsWith('image/') ? 'image' : mime.startsWith('video/') ? 'film' : mime.startsWith('audio/') ? 'music' : /text|json|javascript/.test(mime) || /\.(md|py|rs|go|ts)$/.test(name) ? 'code' : 'file'; }
</script>
<script lang="ts">
  let { name = 'file', size = 18, class: className = '' }: { name?: IconName; size?: number; class?: string } = $props();
  const Glyph = $derived(icons[name]);
</script>
<Glyph {size} strokeWidth={1.75} aria-hidden="true" class="svg-icon {className}" />
