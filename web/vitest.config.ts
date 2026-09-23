import { resolve } from 'node:path';

import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    // Tests run against `shared`'s source, as in the other workspaces.
    alias: { '@holo/shared': resolve(__dirname, '../shared/src/index.ts') },
  },
  test: {
    include: ['test/**/*.test.ts'],
    // three.js core needs no DOM for clips, tracks and property binding, and a
    // node environment keeps the suite fast.
    environment: 'node',
  },
});
