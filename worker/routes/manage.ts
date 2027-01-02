import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import type { AppEnv, DriveFile } from '../types';
import { FOLDER_MIME, type MutationResult } from '../../shared/types';
import { requireAdmin } from '../middleware/auth';
import type { Context } from 'hono';
import { cleanName, quote, readJson, validId, TRASH_MARK, type DriveClient } from '../services/drive-client';
import { record } from '../services/activity';
const manage = new Hono<AppEnv>();
manage.use('*', requireAdmin);
manage.use('*', async (c, next) => {
  const client = c.get('drive'); await client.writable(); await next();
  // After a timeout nobody knows whether Google made the change, so nothing read before it counts.
  if (c.error && !(c.error instanceof HTTPException)) client.invalidatePath('/');
});
/** What one item's failure says. Anything but a clear refusal from Google may still have worked. */
function failed(client: DriveClient, id: string, error: unknown): MutationResult {
  if (error instanceof HTTPException) return { id, ok: false, error: error.message, status: error.status };
  client.invalidatePath('/'); return { id, ok: false, error: 'Google Drive did not answer in time. Refresh to see whether it worked.', status: 502 };
}
interface Body { path?: unknown; folderId?: unknown; name?: unknown; id?: unknown; ids?: unknown; to?: unknown; toId?: unknown; reuse?: unknown }
manage.post('/folder', async c => {
  const client = c.get('drive'), body = await readJson<Body>(c.req.raw), { folder } = await client.folderAt(body.path, body.folderId), name = cleanName(body.name);
  if (body.reuse === true) {
    const page = await client.list([folder.id], `name = '${quote(name)}'`, '', 'name', 2);
    if (page.files.length === 1 && page.files[0].mimeType === FOLDER_MIME) return c.json({ folder: page.files[0], existed: true });
  }
  await client.collision(folder.id, name);
  const created = await client.json<DriveFile>('/files', { fields: 'id,name,mimeType,parents' }, { method: 'POST', body: JSON.stringify({ name, mimeType: FOLDER_MIME, parents: [folder.id] }) });
  client.added(); record(c, 'folder', [created]); return c.json({ folder: created, existed: false }, 201);
});
manage.patch('/rename', async c => {
  const client = c.get('drive'), body = await readJson<Body>(c.req.raw), resolved = await client.folderAt(body.path, body.folderId), name = cleanName(body.name), id = validId(body.id);
  const file = await client.child(id, resolved.folder.id);
  if (file.capabilities?.canRename === false) throw new HTTPException(403, { message: 'Drive does not allow renaming this item.' });
  if (name === file.name) return c.json({ item: file });
  await client.collision(resolved.folder.id, name, id);
  const item = await client.json<DriveFile>(`/files/${id}`, { fields: 'id,name,mimeType,parents' }, { method: 'PATCH', body: JSON.stringify({ name }) });
  client.invalidatePath(resolved.path); record(c, 'rename', [{ id, name }], file.name); return c.json({ item });
});
async function batch(c: Context<AppEnv>, mode: 'move' | 'copy' | 'trash') {
  const client = c.get('drive'), body = await readJson<Body>(c.req.raw), changed: { id: string; name: string }[] = [];
  if (!Array.isArray(body.ids) || body.ids.length < 1 || body.ids.length > 12) throw new HTTPException(400, { message: 'Send between 1 and 12 selected IDs per request. Larger selections must be split into groups of 12.' });
  const ids = [...new Set(body.ids.map(validId))], source = mode === 'trash' && body.path === '' ? null : await client.folderAt(body.path, body.folderId), target = mode === 'trash' ? null : await client.folderAt(body.to, body.toId);
  // Reserve three calls per move and two per trash before any write, including on deep paths.
  if (client.remaining() < ids.length * (target ? 3 : 2)) throw new HTTPException(422, { message: 'Select fewer items in this deeply nested folder and try again.' });
  const names = new Set<string>();
  const planned = await Promise.allSettled(ids.map(async id => {
    const file = source ? await client.child(id, source.folder.id) : await liveItem(client, id);
    if (mode === 'copy') {
      // Drive's API copies files only; a folder copy would need one call per nested item.
      if (file.mimeType === FOLDER_MIME) throw new HTTPException(400, { message: `“${file.name}” is a folder. Google Drive can only copy files.` });
      // Pasting into the same folder makes "Copy of …", like Google Drive.
      const name = file.parents?.includes(target!.folder.id) ? 'Copy of ' + file.name : file.name;
      if (names.has(name)) throw new HTTPException(409, { message: 'The selection contains duplicate names. Copy these items separately.' });
      names.add(name); await client.collision(target!.folder.id, name);
      return { file, skip: false, name };
    }
    if (target) {
      if (file.parents?.includes(target.folder.id)) return { file, skip: true };
      if (file.capabilities?.canMoveItemWithinDrive === false) throw new HTTPException(403, { message: `Drive does not allow moving “${file.name}”.` });
      if (file.mimeType === FOLDER_MIME && target.breadcrumbs.some(crumb => crumb.id === id)) throw new HTTPException(400, { message: 'A folder cannot be moved into itself or a descendant.' });
      if (names.has(file.name)) throw new HTTPException(409, { message: 'The selection contains duplicate names. Move these items separately.' });
      names.add(file.name); await client.collision(target.folder.id, file.name, id);
    } else if (file.capabilities?.canTrash === false) throw new HTTPException(403, { message: `Drive does not allow trashing “${file.name}”.` });
    return { file, skip: false };
  }));
  const results: MutationResult[] = await Promise.all(planned.map(async (plan, i) => {
    try {
      if (plan.status === 'rejected') throw plan.reason;
      if (!plan.value.skip) {
        const { file } = plan.value;
        if (mode === 'copy') { const name = (plan.value as { name: string }).name, copy = await client.json<DriveFile>(`/files/${file.id}/copy`, { fields: 'id' }, { method: 'POST', body: JSON.stringify({ name, parents: [target!.folder.id] }) }); changed.push({ id: copy.id, name }); client.invalidateFolder(target!.folder.id); return { id: ids[i], ok: true }; }
        await client.json(`/files/${file.id}`, target ? { addParents: target.folder.id, removeParents: file.parents!.join(','), fields: 'id' } : { fields: 'id' }, { method: 'PATCH', body: JSON.stringify(target ? {} : { trashed: true, appProperties: { [TRASH_MARK]: '1' } }) });
        // Invalidate as each write finishes, including partial batches.
        changed.push({ id: file.id, name: file.name }); client.invalidateFolder(file.parents![0]);
      }
      return { id: ids[i], ok: true };
    } catch (error) { return failed(client, ids[i], error); }
  }));
  record(c, mode, changed, target?.breadcrumbs.at(-1)?.name);
  return results;
}
manage.patch('/move', async c => {
  const results = await batch(c, 'move');
  if (results.every(r => !r.ok && r.status === 409)) return c.json({ error: results.map(r => r.error).join(' '), results }, 409);
  return c.json({ results }, results.some(r => !r.ok) ? 207 : 200);
});
manage.post('/trash', async c => { const results = await batch(c, 'trash'); return c.json({ results }, results.some(r => !r.ok) ? 207 : 200); });
async function liveItem(client: DriveClient, id: string) {
  const file = await client.json<DriveFile>(`/files/${id}`, { fields: 'id,name,parents,trashed,capabilities(canTrash,canDelete)' });
  if (file.name.toLowerCase() === '.password') throw new HTTPException(404, { message: 'Item not found inside this index.' });
  if (file.trashed) throw new HTTPException(409, { message: `“${file.name}” is already in Trash.` });
  await client.contained(file.parents?.[0] || '');
  return file;
}
// Undo for trash. Only items trashed out of the folder the page is showing come back, so an ID can't restore anything else.
// The Trash page sends an empty path, and then the item's folder must be inside this index.
manage.post('/restore', async c => {
  const client = c.get('drive'), body = await readJson<Body>(c.req.raw);
  if (!Array.isArray(body.ids) || body.ids.length < 1 || body.ids.length > 12) throw new HTTPException(400, { message: 'Send between 1 and 12 IDs per request.' });
  const folder = body.path === '' ? null : (await client.folderAt(body.path, body.folderId)).folder, changed: DriveFile[] = [];
  const results: MutationResult[] = await Promise.all([...new Set(body.ids.map(validId))].map(async id => {
    try {
      // Read fresh: a cached copy may still say it isn't in the trash.
      const file = await client.json<DriveFile>(`/files/${id}`, { fields: 'id,name,parents,trashed' });
      if (!folder) await client.contained(file.parents?.[0] || '');
      else if (!file.parents?.includes(folder.id)) throw new HTTPException(404, { message: 'This item is no longer in the selected folder.' });
      if (file.trashed) { await client.json(`/files/${id}`, { fields: 'id' }, { method: 'PATCH', body: JSON.stringify({ trashed: false, appProperties: { [TRASH_MARK]: null } }) }); changed.push(file); }
      return { id, ok: true };
    } catch (error) { return failed(client, id, error); }
  }));
  client.invalidatePath('/'); record(c, 'restore', changed);
  return c.json({ results }, results.some(r => !r.ok) ? 207 : 200);
});
// "Empty trash" sends the items deleted through this index, a few at a time. Google's own command would empty the whole
// account's trash. Nothing brings these back, so each one is read fresh and checked first.
async function erase(c: Context<AppEnv>, live: boolean) {
  const client = c.get('drive'), body = await readJson<Body>(c.req.raw), erased: DriveFile[] = [];
  if (!Array.isArray(body.ids) || body.ids.length < 1 || body.ids.length > 12) throw new HTTPException(400, { message: 'Send between 1 and 12 IDs per request.' });
  const results: MutationResult[] = await Promise.all([...new Set(body.ids.map(validId))].map(async id => {
    try {
      const file = live ? await liveItem(client, id) : await client.json<DriveFile>(`/files/${id}`, { fields: 'id,name,parents,trashed,explicitlyTrashed,appProperties,capabilities(canDelete)' });
      if (!live) {
        if (!file.trashed || file.explicitlyTrashed === false) throw new HTTPException(409, { message: `“${file.name}” is not in the trash itself, so it was kept.` });
        if (!file.appProperties?.[TRASH_MARK]) throw new HTTPException(409, { message: `“${file.name}” was not deleted through this index, so it was kept.` });
        await client.contained(file.parents?.[0] || '');
      }
      if (file.capabilities?.canDelete === false) throw new HTTPException(403, { message: `Google Drive lets only the owner or a manager delete “${file.name}” for good.` });
      await client.json(`/files/${id}`, {}, { method: 'DELETE' }); erased.push(file);
      return { id, ok: true };
    } catch (error) { return failed(client, id, error); }
  }));
  client.added(); record(c, 'erase', erased);
  return c.json({ results }, results.some(r => !r.ok) ? 207 : 200);
}
manage.post('/erase', c => erase(c, false));
manage.post('/erase-live', c => erase(c, true));
manage.post('/copy', async c => { const results = await batch(c, 'copy'); return c.json({ results }, results.some(r => !r.ok) ? 207 : 200); });
export default manage;
