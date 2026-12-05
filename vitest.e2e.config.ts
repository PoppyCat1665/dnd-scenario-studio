import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/e2e/**/*.test.ts'],
    exclude: ['src/**', 'node_modules/**', 'dist/**'],
    environment: 'node',
    testTimeout: 10000,
    hookTimeout: 10000,
    sequence: {
      shuffle: false,
    },
  },
});
