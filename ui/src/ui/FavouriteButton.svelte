<script lang="ts">
  import Icon from './Icon.svelte';
  import type { DriveFile } from '../../../shared/types';
  import { isFavourite, toggleFavourite } from '../lib/saved.svelte';
  let { file, compact = false }: { file: DriveFile; compact?: boolean } = $props();
  const on = $derived(isFavourite(file)), label = $derived(on ? 'Remove from favourites' : 'Add to favourites');
</script>
<button type="button" class="favourite-button {compact ? 'btn-icon' : 'btn-quiet'}" class:on aria-pressed={on} aria-label={compact ? 'Favourite ' + file.name : undefined} title={label} onclick={() => toggleFavourite(file)}><Icon name="star" size={16} />{#if !compact}{label}{/if}</button>
<style>.on :global(.svg-icon) { fill: currentColor; }</style>
