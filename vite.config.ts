/// <reference types="vitest/config" />
import { defineConfig } from 'vite';

export default defineConfig({
  // Relative base so the build works under any GitHub Pages repo path
  // (https://user.github.io/<repo>/) or any other static host.
  base: './',
  server: { host: true },
  build: { target: 'es2020', sourcemap: true },
  test: {
    include: ['tests/**/*.test.ts'],
  },
});
