<script lang="ts">
  import { api, rawUrl, message, downloadUrl, canDownload } from '../lib/api';
  import { appState } from '../lib/stores.svelte';
  import { bytes, date } from '../lib/format';
  import { markdown } from '../lib/markdown';
  import type { DriveFile } from '../../../shared/types';
  import Icon from '../ui/Icon.svelte';
  import CopyButton from '../ui/CopyButton.svelte';
  import EmptyState from '../ui/EmptyState.svelte';
  let { id }: { id: string } = $props();
  let file = $state<DriveFile | null>(null), path = $state(''), text = $state<string | null>(null), busy = $state(true), textBusy = $state(false), error = $state(''), textError = $state('');
  const workspace = $derived(file?.mimeType.startsWith('application/vnd.google-apps.') && !file.mimeType.endsWith('.folder'));
  const isText = $derived(!!file && (/^(text\/|application\/(json|javascript|xml|x-yaml))/.test(file.mimeType) || /\.(md|txt|srt|log|py|ts|js|rs|go|css|html|json|yaml|yml|sh)$/i.test(file.name)));
  const isMarkdown = $derived(!!file && /\.(md|markdown)$/i.test(file.name));
  $effect(() => {
    const current = id, controller = new AbortController(); file = null; text = null; error = ''; textError = ''; busy = true;
    api.file(current, controller.signal).then(data => { if (!controller.signal.aborted) { file = data.file; path = data.path; } }).catch(e => { if (!controller.signal.aborted) error = message(e); }).finally(() => { if (!controller.signal.aborted) busy = false; });
    return () => controller.abort();
  });
  $effect(() => {
    if (!file || !isText) return;
    if (Number(file.size || 0) > 5 * 1024 * 1024) { textError = 'This file is larger than the 5 MiB text preview limit. Download it to read the full file.'; return; }
    const current = file, controller = new AbortController(); textBusy = true;
    (async () => {
      try {
        const response = await fetch(rawUrl(current.id), { signal: controller.signal });
        if (!response.ok || !response.body) throw new Error('Could not load the text preview. Download the file or try again.');
        const reader = response.body.getReader(), decoder = new TextDecoder(); let length = 0, content = '';
        for (;;) { const part = await reader.read(); if (part.done) break; length += part.value.byteLength; if (length > 5 * 1024 * 1024) { await reader.cancel(); throw new Error('Text preview is limited to 5 MiB. Download this file to read it.'); } content += decoder.decode(part.value, { stream: true }); }
        if (!controller.signal.aborted) text = content + decoder.decode();
      } catch (e) { if (!controller.signal.aborted) textError = message(e); } finally { if (!controller.signal.aborted) textBusy = false; }
    })();
    return () => controller.abort();
  });
</script>
<div class="page"><header class="page-head spread"><div class="preview-heading"><a class="btn btn-link" href={'/?path=' + encodeURIComponent(path.slice(0, path.lastIndexOf('/') + 1) || appState.currentPath)}><Icon name="back" size={16} />Back to folder</a><h1>{file?.name || 'File preview'}</h1></div></header>{#if error}<div class="feedback" data-tone="danger" role="alert">{error}</div>{:else if busy}<div class="loading-state" role="status"><span class="spinner"></span>Loading preview…</div>{:else if file}<div class="split preview-split"><section class="panel preview-canvas" class:textual={isText} aria-label="File preview">{#if file.mimeType.startsWith('video/')}<video controls preload="metadata" src={rawUrl(file.id)} onerror={() => textError = 'This video format could not play in your browser. Download it to use another player.'}><track kind="captions" />Your browser does not support video.</video>{:else if file.mimeType.startsWith('audio/')}<div class="audio-preview"><span class="tile tile-lg"><Icon name="music" size={40} /></span><h2>{file.name}</h2><audio controls preload="metadata" src={rawUrl(file.id)} onerror={() => textError = 'This audio format could not play in your browser. Download it to use another player.'}></audio></div>{:else if file.mimeType.startsWith('image/')}<img class="image-preview" src={rawUrl(file.id)} alt={file.name} onerror={() => textError = 'This image could not be displayed. Download the file to view it.'} />{:else if file.mimeType === 'application/pdf'}<iframe title={'PDF preview of ' + file.name} src={rawUrl(file.id)} sandbox="allow-same-origin" class="document-preview"></iframe>{:else if isText}{#if textBusy}<div class="loading-state" role="status">Loading text…</div>{:else if text !== null}{#if isMarkdown}<article class="markdown-preview">{@html markdown(text)}</article>{:else}<pre class="code text-preview"><code>{text}</code></pre>{/if}{/if}{:else}<EmptyState icon="file" title={workspace ? 'Google Workspace file' : 'No browser preview'} description={workspace ? 'Download an Office copy, or export a PDF below.' : 'Download this file to open it in a compatible app.'} />{/if}{#if textError}<p class="feedback" data-tone="danger" role="alert">{textError}</p>{/if}</section><aside class="panel panel-pad metadata-panel"><h2>File details</h2><dl class="kv"><div><dt>Name</dt><dd>{file.name}</dd></div><div><dt>Size</dt><dd class="numeric">{bytes(file.size)}</dd></div><div><dt>Modified</dt><dd class="numeric">{date(file.modifiedTime)}</dd></div><div><dt>Created</dt><dd class="numeric">{date(file.createdTime)}</dd></div><div><dt>Type</dt><dd><code>{file.mimeType}</code></dd></div>{#if file.md5Checksum}<div><dt>MD5</dt><dd><code>{file.md5Checksum}</code></dd></div>{/if}</dl>{#if canDownload(file, appState.config)}<a class="btn btn-primary" href={downloadUrl(file)} download><Icon name="download" />{workspace ? 'Download Office copy' : 'Download file'}</a>{#if workspace}<a class="btn btn-quiet" href={'/api/export/' + file.id + '?mimeType=application/pdf'} download><Icon name="file" />Export as PDF</a>{/if}{/if}<CopyButton value={location.origin + '/preview/' + file.id} label="Copy share link" />{#if canDownload(file, appState.config)}<CopyButton value={new URL(downloadUrl(file), location.origin).href} label="Copy direct link" /><label class="field"><span>Direct link</span><input class="copy-field" readonly value={new URL(downloadUrl(file), location.origin).href} onclick={(e) => e.currentTarget.select()} /></label>{/if}</aside></div>{/if}</div>
