import { resolve } from 'node:path';

import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    // Tests run against `shared`'s source, not its build output — see the same
    // note in functions/vitest.config.ts.
    alias: { '@holo/shared': resolve(__dirname, '../../shared/src/index.ts') },
  },
  test: {
    include: ['test/**/*.test.ts'],
    environment: 'node',
    // Blender takes seconds to start, and the integration tests run it.
    testTimeout: 180_000,
    hookTimeout: 180_000,
  },
});
