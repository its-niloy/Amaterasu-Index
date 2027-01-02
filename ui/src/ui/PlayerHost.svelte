<script lang="ts">
  import Icon from './Icon.svelte';
  import MediaPlayer from './MediaPlayer.svelte';
  import { itemUrl } from '../lib/api';
  import { player, playerBox, closePlayer } from '../lib/player.svelte';
  const video = $derived(!!player.file?.mimeType.startsWith('video/'));
</script>
<!-- Away from the preview page, whatever is playing carries on in this small window. -->
{#if player.file}
  <section class="mini-player" class:away={!player.docked} class:audio={!video} aria-label="Now playing">
    <div class="mini-head"><Icon name={video ? 'film' : 'music'} size={16} /><a class="truncate" href={itemUrl(player.file)} title="Open in full size">{player.file.name}</a><button class="btn-icon" type="button" aria-label="Stop and close the player" onclick={closePlayer}><Icon name="x" size={16} /></button></div>
    <div><div class="player-box" use:playerBox><MediaPlayer file={player.file} siblings={player.siblings} autoplay={player.autoplay} mini={!player.docked} /></div></div>
  </section>
{/if}
<style>
  .mini-player { display: none; }
  .mini-player.away { display: block; position: fixed; right: max(var(--space-5), env(safe-area-inset-right)); bottom: max(var(--space-5), env(safe-area-inset-bottom)); z-index: var(--layer-sticky); width: min(22rem, calc(100vw - 2rem)); overflow: hidden; border: 1px solid var(--line-strong); border-radius: var(--radius); background: var(--surface-float); box-shadow: var(--shadow-float); animation: appear .2s .25s both; }
  .mini-head { display: flex; align-items: center; gap: var(--space-2); padding: var(--space-1) var(--space-1) var(--space-1) var(--space-3); font-size: var(--text-small); }
  .mini-head a { flex: 1; min-width: 0; color: var(--text); text-decoration: none; font-weight: 540; }
  .mini-head a:hover { text-decoration: underline; }
  .mini-head button { border-color: transparent; background: transparent; box-shadow: none; }
  /* The next track's page loads in this time, so skipping through a playlist doesn't flash the window. */
  @keyframes appear { from { opacity: 0; transform: translateY(.5rem); } }
  @media (max-width: 40rem) { .mini-player.away { left: max(var(--space-4), env(safe-area-inset-left)); right: max(var(--space-4), env(safe-area-inset-right)); width: auto; } }
</style>
