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
    // Only these are injected, by name. Handing the whole environment to
    // `define` would put OPERATOR_PASSWORD into the bundle.
    define: {
      __PUBLIC_BASE_URL__: JSON.stringify(publicBaseUrl),
      __OUTPUT_FORMATS__: JSON.stringify(outputFormats),
      __HOLO_ENABLE_UNVERIFIED_USDZ__: JSON.stringify(env['HOLO_ENABLE_UNVERIFIED_USDZ'] ?? ''),
    },
    server: {
      // The phone reaches the API on :5000; the operator gets hot reload here
      // and the same `/api` path, so no code branches on which server it is
      // talking to (decisions/0002).
      host: '0.0.0.0',
      port: Number(env['WEB_PORT'] ?? 5173),
      // Fail loudly rather than drifting to the next free port: a dev server
      // silently on 5174 is one the operator will not find and the notes will
      // not match.
      strictPort: true,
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
