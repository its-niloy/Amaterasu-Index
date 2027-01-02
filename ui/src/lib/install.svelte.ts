/** The browser's own "Install app" prompt, kept until the visitor asks for it. Browsers that don't offer one never show the button. */
type Prompt = Event & { prompt: () => Promise<unknown> };
export const install = $state({ prompt: null as Prompt | null });
addEventListener('beforeinstallprompt', event => { event.preventDefault(); install.prompt = event as Prompt; });
addEventListener('appinstalled', () => { install.prompt = null; });
export function installApp() { const prompt = install.prompt; install.prompt = null; void prompt?.prompt(); }
