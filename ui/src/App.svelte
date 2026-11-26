<script lang="ts">
  import { displayPath } from './lib/format';
  import { onMount } from 'svelte';
  import Shell from './ui/Shell.svelte';
  import BrowserPage from './pages/BrowserPage.svelte';
  import SearchPage from './pages/SearchPage.svelte';
  import UploadPage from './pages/UploadPage.svelte';
  import PreviewPage from './pages/PreviewPage.svelte';
  import LoginPage from './pages/LoginPage.svelte';
  import EmptyState from './ui/EmptyState.svelte';
  import { appState, navigate, refreshConfig, refreshQuota } from './lib/stores.svelte';
  import { api, browseUrl, previewUrl, message } from './lib/api';
  import { FOLDER_MIME } from '../../shared/types';
  import { uploadQueue } from './lib/uploads.svelte';
  const route = $derived(appState.url.pathname);
  let openError = $state('');
  $effect(() => { if (!route.startsWith('/open/')) return; const id = displayPath(route.slice(6)), controller = new AbortController(); openError = ''; api.file(id, controller.signal).then(({ file, path }) => { if (!controller.signal.aborted) navigate(file.mimeType === FOLDER_MIME ? browseUrl(path) : previewUrl(file.id)); }).catch(e => { if (!controller.signal.aborted) openError = message(e); }); return () => controller.abort(); });
  const loadQuota = () => { if (appState.config && !appState.config.signInRequired && (appState.config.display?.showQuota !== false || appState.config.admin)) void refreshQuota(); };
  async function load() { await refreshConfig(); loadQuota(); }
  onMount(() => {
    void load();
    const pop = () => appState.url = new URL(location.href);
    // Any API call that finds the visitor signed out brings back the sign-in page.
    const signin = () => { void load(); };
    window.addEventListener('popstate', pop); window.addEventListener('amaterasu:signin', signin);
    return () => { window.removeEventListener('popstate', pop); window.removeEventListener('amaterasu:signin', signin); };
  });
  import SiteFooter from './ui/SiteFooter.svelte';
  function click(event: MouseEvent) { if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return; const anchor = (event.target as Element)?.closest('a'); if (!anchor || anchor.target || anchor.hasAttribute('download')) return; const url = new URL(anchor.href); if (url.origin !== location.origin || url.pathname.startsWith('/api/') || url.hash) return; event.preventDefault(); navigate(url.pathname + url.search); }
  function keydown(event: KeyboardEvent) { if (event.key.toLowerCase() === 'f' && (event.metaKey || event.ctrlKey) && !document.querySelector('dialog[open]')) { const input = document.getElementById('file-search') as HTMLInputElement | null; if (input) { event.preventDefault(); input.focus(); input.select(); } } }
  function leaving(event: BeforeUnloadEvent) { if (uploadQueue.jobs.some(job => ['uploading', 'queued', 'paused'].includes(job.status))) { event.preventDefault(); event.returnValue = ''; } }
</script>
<svelte:window onclick={click} onkeydown={keydown} onbeforeunload={leaving} />
{#if appState.config?.signInRequired}<main id="main" class="gate-page"><LoginPage gate /><SiteFooter /></main>{:else}
<Shell>{#if appState.configError}<div class="feedback config-feedback" data-tone="danger" role="alert"><span>{appState.configError}</span><button class="btn-quiet" type="button" onclick={() => { void load(); }}>Reconnect</button></div>{/if}{#if route === '/'}<BrowserPage />{:else if route === '/search'}<SearchPage />{:else if route === '/uploads'}<UploadPage />{:else if route === '/login'}<LoginPage />{:else if route.startsWith('/preview/')}<PreviewPage id={displayPath(route.slice(9))} />{:else if route.startsWith('/open/')}<EmptyState title={openError ? 'Could not open this item' : 'Opening item…'} description={openError || 'Resolving its location inside this index.'} />{:else}<EmptyState title="Page not found" description="This address doesn’t point to a page in your index."><a class="btn btn-primary" href="/">Browse files</a></EmptyState>{/if}</Shell>{/if}
