import { resolve } from 'node:path';

import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: {
      // Tests run against `shared`'s SOURCE, not its build output. Otherwise
      // editing a shared type and running the suite silently tests the last
      // build — which is how `FILE_SIZE_LIMITS is undefined` shows up in a
      // test of code that is perfectly correct.
      //
      // The build itself is not skipped: `npm test` runs build:shared and
      // build:functions before the suites.
      '@holo/shared': resolve(__dirname, '../shared/src/index.ts'),
    },
  },
  test: {
    include: ['test/**/*.test.ts'],
    environment: 'node',
    // Building a GLB fixture in code is not instantaneous; give the slower
    // extraction tests room without hiding a genuine hang.
    testTimeout: 20_000,
  },
});
