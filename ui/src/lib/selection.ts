export function selectRange<T>(selected: T[], ordered: T[], anchor: T | undefined, item: T, event: Pick<MouseEvent, 'ctrlKey' | 'metaKey' | 'shiftKey'>) {
  const toggle = event.ctrlKey || event.metaKey;
  const start = anchor === undefined ? -1 : ordered.indexOf(anchor);
  const end = ordered.indexOf(item);
  if (event.shiftKey && start >= 0 && end >= 0) {
    const range = ordered.slice(Math.min(start, end), Math.max(start, end) + 1);
    return toggle ? [...new Set([...selected, ...range])] : range;
  }
  if (toggle) return selected.includes(item) ? selected.filter(value => value !== item) : [...selected, item];
  return [item];
}
