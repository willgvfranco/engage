import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Workspaces and demo data hold copies of other projects, with their own tests.
    include: ['server/test/**/*.test.ts'],
  },
});
