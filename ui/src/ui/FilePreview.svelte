<script lang="ts">
  import { message } from '../lib/api';
  import { markdown } from '../lib/markdown';
  import type { DriveFile } from '../../../shared/types';
  import { officeKind } from '../lib/office-kind';
  import EmptyState from './EmptyState.svelte';
  import OfficePreview from './OfficePreview.svelte';
  /** Shows any file that isn't video or audio. `src` is the file itself, from the index or from a guest link. */
  let { file, src }: { file: DriveFile; src: string } = $props();
  const LIMIT = 5 * 1024 * 1024;
  let text = $state<string | null>(null), busy = $state(false), error = $state('');
  const isText = $derived(/^(text\/|application\/(json|javascript|xml|x-yaml))/.test(file.mimeType) || /\.(md|txt|srt|log|py|ts|js|rs|go|css|html|json|yaml|yml|sh)$/i.test(file.name));
  const isMarkdown = $derived(/\.(md|markdown)$/i.test(file.name));
  const office = $derived(file.capabilities?.canDownload === false ? null : officeKind(file));
  const workspace = $derived(file.mimeType.startsWith('application/vnd.google-apps.'));
  $effect(() => {
    const address = src, controller = new AbortController(); text = null; error = '';
    if (!isText) return;
    if (Number(file.size || 0) > LIMIT) { error = 'This file is larger than the 5 MiB text preview limit. Download it to read the full file.'; return; }
    busy = true;
    (async () => {
      try {
        const response = await fetch(address, { signal: controller.signal });
        if (!response.ok || !response.body) throw new Error('Could not load the text preview. Download the file or try again.');
        const reader = response.body.getReader(), decoder = new TextDecoder(); let length = 0, content = '';
        for (;;) { const part = await reader.read(); if (part.done) break; length += part.value.byteLength; if (length > LIMIT) { await reader.cancel(); throw new Error('Text preview is limited to 5 MiB. Download this file to read it.'); } content += decoder.decode(part.value, { stream: true }); }
        if (!controller.signal.aborted) text = content + decoder.decode();
      } catch (e) { if (!controller.signal.aborted) error = message(e); } finally { if (!controller.signal.aborted) busy = false; }
    })();
    return () => controller.abort();
  });
</script>
{#if file.mimeType.startsWith('image/')}<img class="image-preview" {src} alt={file.name} onerror={() => error = 'This image could not be displayed. Download the file to view it.'} />
{:else if file.mimeType === 'application/pdf'}<iframe title={'PDF preview of ' + file.name} {src} class="document-preview"></iframe>
{:else if office}<OfficePreview {src} kind={office} name={file.name} />
{:else if isText}{#if busy}<div class="loading-state" role="status">Loading text…</div>{:else if text !== null}{#if isMarkdown}<article class="markdown-preview">{@html markdown(text)}</article>{:else}<pre class="code text-preview"><code>{text}</code></pre>{/if}{/if}
{:else}<EmptyState icon="file" title={workspace ? 'Google Workspace file' : 'No browser preview'} description={workspace ? 'Download an Office copy, or pick another format beside it.' : 'Download this file to open it in a compatible app.'} />{/if}
{#if error}<p class="feedback" data-tone="danger" role="alert">{error}</p>{/if}
