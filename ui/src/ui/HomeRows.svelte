<script lang="ts">
  import Icon, { fileIcon } from './Icon.svelte';
  import { saved, rememberWatching } from '../lib/saved.svelte';
  import { previewUrl, itemUrl } from '../lib/api';
  import { duration } from '../lib/format';
</script>
<!-- The visitor's own shortcuts on the home page. Both rows come from this browser, and neither shows until it has something in it. -->
{#if saved.watching.length}
  <section class="home-row" aria-labelledby="watching-title"><h2 id="watching-title">Continue watching</h2>
    <ul>{#each saved.watching as item (item.id)}<li class="watch"><a href={previewUrl(item.id)}><span class="frame"><Icon name="film" size={24} /><img src={'/api/thumb/' + encodeURIComponent(item.id)} alt="" loading="lazy" onerror={(e) => (e.currentTarget as HTMLImageElement).style.display = 'none'} /><i style:width="{item.at / item.length * 100}%"></i></span><strong class="truncate" title={item.name}>{item.name}</strong><span class="small muted numeric">{duration(item.length - item.at)} left</span></a><button class="btn-icon" type="button" title="Remove" aria-label={'Remove ' + item.name + ' from Continue watching'} onclick={() => rememberWatching(item.id, '', null, 0)}><Icon name="x" size={14} /></button></li>{/each}</ul>
  </section>
{/if}
{#if saved.favourites.length}
  <section class="home-row" aria-labelledby="favourites-title"><div class="spread"><h2 id="favourites-title">Favourites</h2>{#if saved.favourites.length > 6}<a class="btn btn-link" href="/favourites">See all {saved.favourites.length}</a>{/if}</div>
    <ul>{#each saved.favourites.slice(0, 12) as file (file.id)}<li><a class="btn btn-quiet favourite" href={itemUrl(file)}><Icon name={fileIcon(file.mimeType, file.name)} size={18} /><span class="truncate" title={file.name}>{file.name}</span></a></li>{/each}</ul>
  </section>
{/if}
<style>
  .home-row { display: grid; gap: var(--space-3); min-width: 0; }
  h2 { font-size: var(--text-section); }
  ul { list-style: none; margin: calc(var(--space-1) * -1); padding: var(--space-1); display: flex; gap: var(--space-3); overflow-x: auto; scrollbar-width: thin; }
  li { flex-shrink: 0; position: relative; }
  .watch { width: 13rem; }
  .watch a { display: grid; gap: 2px; color: var(--text); text-decoration: none; border-radius: var(--radius-sm); }
  .watch strong { font-size: var(--text-small); font-weight: 560; margin-top: var(--space-1); }
  .frame { position: relative; display: grid; place-items: center; aspect-ratio: 16 / 9; overflow: hidden; border-radius: var(--radius-sm); background: var(--surface-sunken); color: var(--text-muted); border: 1px solid var(--line); transition: border-color var(--transition-fast); }
  .watch a:hover .frame { border-color: var(--line-strong); }
  .frame img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
  .frame i { position: absolute; left: 0; bottom: 0; height: 4px; background: var(--accent); box-shadow: 0 0 0 1px var(--surface); }
  .watch > button { position: absolute; top: var(--space-1); right: var(--space-1); min-width: 2rem; width: 2rem; min-height: 2rem; height: 2rem; padding: 0; background: var(--surface-float); }
  .favourite { max-width: 16rem; }
  @media (pointer: coarse) { .watch > button { min-width: 2.75rem; width: 2.75rem; min-height: 2.75rem; height: 2.75rem; } }
</style>
