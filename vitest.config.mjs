import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'jsdom',
    include: ['tests/js/**/*.test.mjs'],
    testTimeout: 15000,
    coverage: {
      provider: 'v8',
      reporter: ['text', 'lcov'],
      reportsDirectory: 'coverage/js',
      include: ['web/**/*.js'],
      exclude: ['**/*.min.js', '**/assets/**'],
      all: true
    }
  }
});
