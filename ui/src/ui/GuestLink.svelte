<script lang="ts">
  import Modal from './Modal.svelte';
  import CopyButton from './CopyButton.svelte';
  import { api, message } from '../lib/api';
  import { appState } from '../lib/stores.svelte';
  import { date } from '../lib/format';
  import { FOLDER_MIME, type DriveFile } from '../../../shared/types';
  /** A link to one file or folder that ends on a date and can have its own password. It works without signing in. */
  let { file, onclose }: { file: DriveFile; onclose: () => void } = $props();
  const local = (days: number) => { const d = new Date(Date.now() + days * 86400_000); return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 10); };
  let until = $state(local(7)), password = $state(''), link = $state(''), ends = $state(0), busy = $state(false), error = $state('');
  async function create() {
    busy = true; error = '';
    // The link works through the whole of its last day, where the person making it is.
    try { const made = await api.share(file.id, new Date(until + 'T23:59:59').getTime(), password); link = location.origin + '/s/' + made.token; ends = made.expires; } catch (e) { error = message(e); } finally { busy = false; }
  }
</script>
<Modal title="Guest link" {onclose}>
  {#if link}
    <p>Anyone with this link can open “{file.name}” until the end of {date(new Date(ends).toISOString())}{password ? ', after typing the password' : ''}.</p>
    <label class="field"><span>Link</span><input class="copy-field" readonly value={link} onclick={(e) => e.currentTarget.select()} /></label>
    <p class="small muted">{password ? 'The password isn’t shown again, so send it now. ' : ''}To end this link early, move {file.mimeType === FOLDER_MIME ? 'the folder' : 'the file'} to trash{appState.config?.adminPassword ? ', or change the admin password to end every guest link' : ''}.</p>
  {:else}
    <form id="guest-form" onsubmit={(e) => { e.preventDefault(); void create(); }}>
      <p>People with the link can open {file.mimeType === FOLDER_MIME ? 'this folder and everything in it' : 'this file'} without signing in{appState.config?.folderPasswords ? ' or typing a folder password' : ''}. They can’t see anything else.</p>
      <label class="field"><span>Last day</span><input type="date" required min={local(0)} max={local(365)} bind:value={until} disabled={busy} /></label>
      <label class="field"><span>Password (optional)</span><input type="text" maxlength="200" autocomplete="off" bind:value={password} disabled={busy} /></label>
    </form>
  {/if}
  {#if error}<p class="feedback" data-tone="danger" role="alert">{error}</p>{/if}
  {#snippet actions()}{#if link}<button class="btn-quiet" type="button" onclick={onclose}>Done</button><CopyButton value={link} />{:else}<button class="btn-quiet" type="button" disabled={busy} onclick={onclose}>Cancel</button><button class="btn-primary" type="submit" form="guest-form" disabled={busy}>{busy ? 'Creating…' : 'Create link'}</button>{/if}{/snippet}
</Modal>
<style>form { display: grid; gap: var(--space-4); }</style>
