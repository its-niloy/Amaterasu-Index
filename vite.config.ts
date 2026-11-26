import { defineConfig } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
const workerProxy = { target: 'http://127.0.0.1:8787', changeOrigin: false };
export default defineConfig({
  root: 'ui',
  plugins: [svelte({ configFile: '../svelte.config.js' })],
  build: { outDir: '../dist/client', emptyOutDir: true },
  server: { proxy: { '/api': workerProxy, '/raw': workerProxy, '/thumb': workerProxy } }
});
