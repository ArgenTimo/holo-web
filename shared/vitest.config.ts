import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    environment: 'node',
    // Generating the schema runs the TypeScript compiler over the sources.
    testTimeout: 30_000,
  },
});
