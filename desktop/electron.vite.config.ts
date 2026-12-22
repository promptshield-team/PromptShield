import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'electron-vite';
import type { Plugin } from 'vite';

/** Strict policy for the built app. The dev server needs inline scripts for hot reload, so it is left out there. */
const CSP =
  "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self'; font-src 'self'; connect-src 'none'; form-action 'none'; base-uri 'none'; frame-src 'none'";
const csp: Plugin = {
  name: 'csp',
  apply: 'build',
  transformIndexHtml: () => [
    {
      tag: 'meta',
      attrs: { 'http-equiv': 'Content-Security-Policy', content: CSP },
      injectTo: 'head-prepend',
    },
  ],
};

export default defineConfig({
  main: {
    build: {
      // The engine is TypeScript source and is bundled. Its libraries, some of them native, are not.
      externalizeDeps: false,
      rollupOptions: {
        input: { index: 'src/main/index.ts', 'engine-host': 'src/main/engine-host.ts' },
        external: [/^electron$/, /^node:/, /^(?!@promptshield\/)(?![./]|[A-Za-z]:|\0).+/],
      },
    },
  },
  preload: {
    build: {
      externalizeDeps: false,
      // A sandboxed preload script has to be CommonJS.
      rollupOptions: {
        input: 'src/preload/index.ts',
        output: { format: 'cjs', entryFileNames: 'index.cjs' },
      },
    },
  },
  renderer: { plugins: [react(), tailwindcss(), csp] },
});
