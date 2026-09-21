import { resolve } from 'node:path';

import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv } from 'vite';

const REPO_ROOT = resolve(__dirname, '..');

export default defineConfig(({ mode }) => {
  // The repository root `.env` is the single place these are configured
  // (08 §8.2); an empty prefix loads keys that are not `VITE_`-named.
  const env = loadEnv(mode, REPO_ROOT, '');

  const publicBaseUrl = env['PUBLIC_BASE_URL'] ?? '';
  const outputFormats = env['OUTPUT_FORMATS'] ?? 'glb';

  return {
    plugins: [react()],
    // Only these two are injected, by name. Handing the whole environment to
    // `define` would put OPERATOR_PASSWORD into the bundle.
    define: {
      __PUBLIC_BASE_URL__: JSON.stringify(publicBaseUrl),
      __OUTPUT_FORMATS__: JSON.stringify(outputFormats),
    },
    server: {
      // The phone reaches the API on :5000; the operator gets hot reload here
      // and the same `/api` path, so no code branches on which server it is
      // talking to (decisions/0002).
      host: '0.0.0.0',
      port: 5173,
      proxy: {
        '/api': { target: 'http://127.0.0.1:5000', changeOrigin: true },
      },
    },
    build: {
      outDir: 'dist',
      emptyOutDir: true,
    },
  };
});
