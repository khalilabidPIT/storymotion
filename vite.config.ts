import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwind from '@tailwindcss/postcss';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const apiTarget = process.env.STORYMOTION_API_URL || process.env.STORYLINE_API_URL || 'http://127.0.0.1:3019';
// Long timeout: the rich-deck endpoint drives the local Claude CLI for many minutes (pptx rebuilds are heavy).
const proxy = { '/api': { target: apiTarget, changeOrigin: true, timeout: 1380000, proxyTimeout: 1380000 } };

const root = path.dirname(fileURLToPath(import.meta.url));
const NOT_APP_DIRS = /^(docs|data|specs|server|scripts|dist|\.specify|\.claude)([\\/]|$)/;
function notTheApp(file: string) {
  const rel = path.relative(root, file);
  return NOT_APP_DIRS.test(rel) || (/^[^\\/]+\.html$/.test(rel) && rel !== 'index.html');
}

export default defineConfig(({ command, isPreview }) => {
  // A machine-wide NODE_ENV=production makes plugin-react skip the fast-refresh
  // preamble while still emitting $RefreshReg$ calls -> blank page in dev.
  if (command === 'serve' && !isPreview) process.env.NODE_ENV = 'development';
  return {
    plugins: [react()],
    css: { postcss: { plugins: [tailwind()] } },
    // Allow Cloudflare quick-tunnel hostnames (cloudflared tunnel --url ...) for sharing.
    // Files that are not the web app (docs, decks made elsewhere, the database, the API) are not
    // watched: an HTML file written there made Vite reload the page, throwing the editor back to
    // the dashboard.
    server: { proxy, allowedHosts: ['.trycloudflare.com'], watch: { ignored: notTheApp } },
    preview: { proxy, allowedHosts: ['.trycloudflare.com'] },
    build: { outDir: 'dist', sourcemap: false },
  };
});
