import type { DriveFile } from '../../../shared/types';
/**
 * One player for the whole app. It sits in the preview page while that page is open, and in a small window
 * everywhere else, so music and video keep playing. Moving the element within one task never pauses it.
 */
export const player = $state({ file: null as DriveFile | null, siblings: [] as DriveFile[], autoplay: false, docked: false });
let box: HTMLElement | null = null, home: HTMLElement | null = null, slot: HTMLElement | null = null, staying = false;
const media = () => box?.querySelector<HTMLMediaElement>('video, audio') ?? null;
export function closePlayer() { media()?.pause(); player.file = null; player.siblings = []; }
/** Shows a file in the player. The same file keeps playing where it was. */
export function showInPlayer(file: DriveFile, siblings: DriveFile[], autoplay = false) { if (player.file?.id !== file.id) { player.file = file; player.autoplay = autoplay; } player.siblings = siblings; }
/** Called just before the page changes to the next track, so the player isn't closed in between. */
export const stayOpen = () => { staying = true; };
/** The element that travels. */
export function playerBox(node: HTMLElement) {
  box = node; home = node.parentElement; if (slot) slot.append(node);
  return { destroy() { node.remove(); box = home = null; } };
}
/** The preview page's place for the player. */
export function playerSlot(node: HTMLElement) {
  slot = node; player.docked = true; staying = false; if (box) node.append(box);
  return { destroy() {
    if (slot !== node) return;
    const playing = staying || media()?.paused === false; slot = null; player.docked = false;
    if (box && home) home.append(box);
    if (!playing) closePlayer();
  } };
}
