<script lang="ts">
  import { onMount, tick } from 'svelte';
  import type { Snippet } from 'svelte';
  import Icon from './Icon.svelte';
  let { title, onclose, children, actions, wide = false }: { title: string; onclose: () => void; children: Snippet; actions?: Snippet; wide?: boolean } = $props();
  let dialog: HTMLDialogElement;
  const id = $props.id();
  const outside = (e: MouseEvent) => { const r = dialog.getBoundingClientRect(); return e.target === dialog && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom); };
  // Selecting text in a field and letting go outside is not a click outside.
  let pressed = false;
  /** The browser can close a dialog by itself. While its work isn't finished, the dialog comes back. */
  async function closed() { if (!dialog?.isConnected || dialog.open) return; onclose(); await tick(); if (dialog?.isConnected && !dialog.open) dialog.showModal(); }
  onMount(() => {
    const previous = document.activeElement as HTMLElement | null;
    dialog.showModal();
    dialog.querySelector<HTMLElement>('input:not([type="hidden"]):not(:disabled), textarea:not(:disabled), select:not(:disabled)')?.focus();
    return () => { dialog.close(); previous?.focus(); };
  });
</script>
<dialog bind:this={dialog} class="dialog" class:dialog-wide={wide} aria-labelledby={id} oncancel={(e) => { e.preventDefault(); onclose(); }} onclose={closed} onpointerdown={(e) => pressed = outside(e)} onclick={(e) => { if (pressed && outside(e)) onclose(); }}>
  <header class="dialog-head"><h2 id={id}>{title}</h2><button class="btn-icon" type="button" aria-label="Close dialog" onclick={onclose}><Icon name="x" /></button></header>
  <div class="dialog-body">{@render children()}</div>
  {#if actions}<footer class="dialog-actions">{@render actions()}</footer>{/if}
</dialog>
