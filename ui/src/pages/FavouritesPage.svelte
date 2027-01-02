<script lang="ts">
  import FileList from '../ui/FileList.svelte';
  import EmptyState from '../ui/EmptyState.svelte';
  import { saved } from '../lib/saved.svelte';
</script>
<div class="page"><header class="page-head"><h1>Favourites</h1><p>Files and folders you starred. They are saved in this browser only.</p></header>
  <section class="panel file-panel" aria-label="Favourites">{#if saved.favourites.length}<FileList files={saved.favourites} />{:else}<EmptyState icon="star" title="No favourites yet" description="Press the star beside a file or folder to keep it here." />{/if}</section></div>
