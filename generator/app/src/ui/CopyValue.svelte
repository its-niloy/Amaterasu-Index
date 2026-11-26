<script lang="ts">
  import Icon from '../../../../ui/src/ui/Icon.svelte';
  import { toast } from '../lib/state.svelte';
  let { value, label, secret = false }: { value: string; label: string; secret?: boolean } = $props();
  let copied = $state(false);
  async function copy() {
    try { await navigator.clipboard.writeText(value); copied = true; toast(label + ' copied.'); setTimeout(() => copied = false, 1800); }
    catch { toast('Copy failed. Select the value and copy it manually.', 'info'); }
  }
</script>
<div class="copy-field">
  <input readonly type={secret ? 'password' : 'text'} {value} aria-label={label} onclick={(e) => e.currentTarget.select()} />
  <button class="btn-quiet" type="button" onclick={copy}><Icon name={copied ? 'check' : 'copy'} size={16} />{copied ? 'Copied' : 'Copy'}</button>
</div>
