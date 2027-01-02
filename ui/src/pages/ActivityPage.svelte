<script lang="ts">
  import { api, message, previewUrl } from '../lib/api';
  import { ACTIONS, ROLES, byDay, describe } from '../lib/activity';
  import { bytes } from '../lib/format';
  import { appState } from '../lib/stores.svelte';
  import type { ActivityPage, ActivitySummary } from '../../../shared/types';
  import EmptyState from '../ui/EmptyState.svelte';
  import Icon from '../ui/Icon.svelte';
  import Select from '../ui/Select.svelte';
  let kind = $state(''), page = $state.raw<ActivityPage | null>(null), summary = $state.raw<ActivitySummary | null>(null), busy = $state(true), error = $state(''), attempt = $state(0);
  const admin = $derived(!!appState.config?.admin), days = $derived(byDay(page?.entries || []));
  $effect(() => {
    void attempt; if (!admin) return;
    const controller = new AbortController(); busy = true; error = '';
    api.activity(kind, 0, controller.signal).then(result => { page = result; summary = result.summary ?? summary; }).catch(e => { if (!controller.signal.aborted) error = message(e); }).finally(() => { if (!controller.signal.aborted) busy = false; });
    return () => controller.abort();
  });
  async function more() {
    const current = page; if (!current?.next) return; busy = true; error = '';
    try { const next = await api.activity(kind, current.next); if (page === current) page = { ...next, entries: [...current.entries, ...next.entries] }; } catch (e) { error = message(e); } finally { busy = false; }
  }
</script>
<div class="page"><header class="page-head"><h1>Activity history</h1><p>Sign-ins, downloads and changes made in this index over the last 90 days.</p></header>
  {#if appState.config && !admin}<section class="panel"><EmptyState icon="shield" title="Sign in to see the activity history" description="Only administrators can open it."><a class="btn btn-primary" href="/login">Admin sign in</a></EmptyState></section>
  {:else if page && !page.enabled}
    <section class="panel panel-pad setup" aria-labelledby="setup-title">
      <header><h2 id="setup-title">Connect a database to start recording</h2><p>Cloudflare’s free plan includes one. It takes a few minutes, and recording starts from then on.</p></header>
      <ol>
        <li><h3>Create the database</h3><p>In the <a href="https://dash.cloudflare.com/?to=/:account/workers/d1" target="_blank" rel="noopener noreferrer">Cloudflare dashboard</a>, open <strong>D1 SQL database</strong> and select <strong>Create Database</strong>. Any name works.</p></li>
        <li><h3>Connect it to this Worker</h3><p>Open <strong>Workers &amp; Pages</strong> and choose this Worker. Under <strong>Bindings</strong>, select <strong>Add binding</strong>, then <strong>D1 database</strong>.</p></li>
        <li><h3>Name the connection</h3><p>Type <code>ACTIVITY</code> as the variable name, choose your database and select <strong>Add binding</strong>.</p></li>
      </ol>
      {#if error}<p class="feedback" data-tone="danger" role="alert">{error}</p>{/if}
      <footer><button class="btn-primary" type="button" disabled={busy} onclick={() => attempt++}>{busy ? 'Checking…' : 'Check connection'}</button><p class="small muted">Deploying with Wrangler or GitHub Actions? Add the database in <code>wrangler.jsonc</code> instead, or the next deploy disconnects it.</p></footer>
    </section>
  {:else}
    {#if summary}<section class="panel panel-pad summary" aria-labelledby="day-title"><div><h2 id="day-title">Last 24 hours</h2><p class="small muted numeric">{summary.saved.toLocaleString()} {summary.saved === 1 ? 'event' : 'events'} saved in the database</p></div>
      {#if summary.rows.length}<dl>{#each summary.rows as row (row.role + row.action)}<div><dt>{ROLES[row.role]} · {ACTIONS[row.action]}</dt><dd class="numeric">{row.count.toLocaleString()}{row.size ? ' · ' + bytes(row.size) : ''}</dd></div>{/each}</dl>{:else}<p class="muted">Nothing happened in the last 24 hours.</p>{/if}
    </section>{/if}
    <section class="panel" aria-label="Activity">
      <div class="explorer-toolbar spread"><div class="filter"><Select label="Show" value={kind} onchange={(value) => kind = value} options={[{ value: '', label: 'Everything' }, { value: 'sign-ins', label: 'Sign-ins' }, { value: 'downloads', label: 'Downloads' }, { value: 'changes', label: 'Changes to files' }, { value: 'errors', label: 'Errors' }]} /></div><button class="btn-icon" type="button" aria-label="Refresh" title="Refresh" disabled={busy} onclick={() => attempt++}><Icon name="refresh" size={16} /></button></div>
      {#if error}<div class="feedback" data-tone="danger" role="alert"><span>{error}</span><button class="btn-quiet" type="button" onclick={() => attempt++}>Retry</button></div>{/if}
      {#each days as day (day.key)}
        <h2 class="day">{day.label}</h2>
        <ul class="entries">{#each day.entries as entry (entry.id)}{@const line = describe(entry)}
          <li class:failed={entry.action === 'sign-in-failed' || entry.action === 'error'}><Icon name={line.icon} size={18} /><p><strong>{line.who}</strong> {line.did} {#if entry.item}{#if entry.itemId && entry.action !== 'trash' && entry.action !== 'erase'}<a href={previewUrl(entry.itemId)}>{entry.item}</a>{:else}<span class="item">{entry.item}</span>{/if}{/if}{line.after ? ' ' + line.after : ''}</p><time class="small numeric" datetime={new Date(entry.at).toISOString()}>{new Date(entry.at).toLocaleString()}</time></li>{/each}
        </ul>
      {:else}{#if busy}<div class="loading-state" role="status"><span class="spinner"></span>Loading the history…</div>{:else if !error}<EmptyState icon="activity" title={kind ? 'Nothing of this kind yet' : 'Nothing recorded yet'} description={kind ? 'Choose “Everything” to see other activity.' : 'Sign-ins, downloads and changes will appear here as they happen.'} />{/if}{/each}
      {#if page?.next}<div class="load-more"><button class="btn-quiet" type="button" disabled={busy} onclick={more}>{busy ? 'Loading…' : 'Load older activity'}</button></div>{/if}
    </section>
  {/if}
</div>
<style>
  .setup { display: grid; gap: var(--space-6); }
  .setup header { display: grid; gap: var(--space-2); }
  .setup h2 { font-size: var(--text-section); }
  .setup p { margin: 0; }
  .setup ol { list-style: none; counter-reset: step; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 15rem), 1fr)); gap: var(--space-6) var(--space-8); }
  .setup li { counter-increment: step; display: grid; grid-template-columns: 1.75rem minmax(0, 1fr); gap: var(--space-2) var(--space-3); align-content: start; align-items: center; }
  .setup li::before { content: counter(step); display: grid; place-items: center; height: 1.75rem; border: 1px solid var(--line-strong); border-radius: var(--radius-full); font-size: var(--text-small); font-weight: 600; font-variant-numeric: tabular-nums; }
  .setup h3 { margin: 0; font-size: var(--text-ui); font-weight: 600; }
  .setup li p { grid-column: 2; color: var(--text-muted); font-size: var(--text-ui); line-height: 1.6; }
  .setup li :is(strong, a, code) { color: var(--text); }
  .setup footer { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-3) var(--space-5); padding-top: var(--space-5); border-top: 1px solid var(--line); }
  .setup footer p { flex: 1 1 18rem; }
  .filter { width: 12rem; }
  .day { margin: 0; padding: var(--space-5) var(--space-5) var(--space-2); font-size: var(--text-ui); }
  .summary { display: grid; gap: var(--space-4); }
  .summary h2 { font-size: var(--text-section); }
  .summary p { margin: 0; }
  dl { margin: 0; display: grid; gap: var(--space-2); }
  dl div { display: flex; justify-content: space-between; gap: var(--space-4); }
  dt { min-width: 0; }
  dd { margin: 0; flex-shrink: 0; font-weight: 600; }
  .entries { list-style: none; margin: 0; padding: 0 var(--space-5) var(--space-2); }
  .entries li { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; align-items: start; gap: var(--space-3); padding: var(--space-3) 0; border-bottom: 1px solid var(--line); }
  .entries li:last-child { border-bottom: 0; }
  .entries li > :global(.svg-icon) { margin-top: 2px; color: var(--text-muted); }
  .entries p { margin: 0; max-width: none; overflow-wrap: anywhere; color: var(--text-muted); }
  .entries :is(strong, .item, a) { color: var(--text); font-weight: 560; }
  .entries .failed > :global(.svg-icon) { color: var(--danger); }
  time { margin-top: 2px; white-space: nowrap; }
  @media (max-width: 40rem) { .entries li { row-gap: 0; } time { grid-column: 2; } }
</style>
