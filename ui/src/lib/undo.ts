import { api, message } from './api';
import { invalidateDirectory, refreshQuota, toast } from './stores.svelte';
/** Says what was trashed and offers to bring it back. The drive is fixed now, because people may move on before they press Undo. */
export function offerUndo(text: string, from: { path: string; folderId: string; drive: number }, ids: string[], restored: () => void) {
  toast(text, 'success', { label: 'Undo', run: async () => {
    try {
      const failed = (await api.batch('restore', from.path, ids, undefined, from.folderId, '', from.drive)).filter(r => !r.ok);
      toast(failed.length ? failed.map(r => r.error).join(' ') : ids.length === 1 ? 'Item restored.' : `${ids.length} items restored.`, failed.length ? 'info' : 'success');
      if (failed.length < ids.length) { invalidateDirectory(); restored(); void refreshQuota(); }
    } catch (e) { toast(message(e), 'info'); }
  } });
}
