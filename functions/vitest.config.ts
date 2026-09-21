import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    environment: 'node',
    // Building a GLB fixture in code is not instantaneous; give the slower
    // extraction tests room without hiding a genuine hang.
    testTimeout: 20_000,
  },
});
