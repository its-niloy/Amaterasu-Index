import { MediaQuery } from 'svelte/reactivity';
/** Phones, upright or sideways: too small for the storage map, which hides its links and never scans there. */
export const phone = new MediaQuery('(max-width: 40rem), (max-height: 30rem) and (pointer: coarse)');
