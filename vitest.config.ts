import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    // Cold stellar-sdk imports are slow on Windows CI agents.
    testTimeout: 30_000,
  },
});
