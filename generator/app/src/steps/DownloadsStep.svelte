<script lang="ts">
  import Toggle from '../ui/Toggle.svelte';
  import { form, downloadOrigin } from '../lib/state.svelte';
  const invalid = $derived(downloadOrigin() === 'invalid');
</script>
<section id="downloads" class="gen-section" aria-labelledby="downloads-heading">
  <header class="section-head"><span class="section-index numeric" aria-hidden="true">5</span><div><h2 id="downloads-heading" tabindex="-1">Downloads &amp; advanced</h2><p>Optional. Skip this section if you’re not sure.</p></div></header>
  <section class="panel" aria-labelledby="media-title">
    <div class="panel-head"><h3 id="media-title" class="panel-title">Media</h3></div>
    <div class="panel-body toggle-grid">
      <Toggle bind:checked={form.videoDownload} title="Allow video downloads" text="When off, videos still play in the browser but have no download button." />
      <Toggle bind:checked={form.audioDownload} title="Allow audio downloads" text="When off, audio still plays in the browser but has no download button." />
    </div>
  </section>
  <section class="panel" aria-labelledby="domain-title">
    <div class="panel-head"><h3 id="domain-title" class="panel-title">Separate download domain</h3></div>
    <div class="panel-body">
      <div class="field"><label for="download-origin">Download address</label><input id="download-origin" bind:value={form.downloadOrigin} placeholder="dl.example.com (leave empty to download from the index itself)" spellcheck="false" aria-invalid={invalid} /><p class="note small muted">Spreads download traffic across a second Worker. Deploy this same <code>worker.js</code> to a second Worker at that address. Download buttons then use it, with links that expire after a day.</p></div>
      {#if invalid}<p class="feedback" data-tone="danger" role="alert">Use an https:// address, such as dl.example.com.</p>{/if}
    </div>
  </section>
  <section class="panel" aria-labelledby="debug-title">
    <div class="panel-head"><h3 id="debug-title" class="panel-title">Troubleshooting</h3></div>
    <div class="panel-body">
      <Toggle bind:checked={form.debug} title="Debug mode" text="Writes error details to the Worker’s logs (Cloudflare dashboard → your Worker → Logs). Visitors never see them." />
    </div>
  </section>
</section>
