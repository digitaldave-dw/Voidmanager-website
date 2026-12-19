/// <reference types="vitest/config" />
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// GitHub Pages project site is served from /<repo>/.
// Repo: github.com/Tacopover/Voidmanager-website
// The Azure Static Web App is served from the root: its workflow builds with VITE_BASE=/.
export default defineConfig({
  base: process.env.VITE_BASE ?? '/Voidmanager-website/',
  plugins: [react()],
  test: {
    environment: 'jsdom',
    globals: false,
    include: ['src/**/*.{test,spec}.{ts,tsx}'],
  },
});
