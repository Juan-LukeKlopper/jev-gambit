import { defineConfig } from 'vite';

/**
 * Vite configuration for the Jev's Gambit browser client.
 *
 * The client talks to the same-origin API. In production the web app and the
 * Worker are served from one origin, so requests are plain relative URLs. In
 * development the Worker runs separately (`wrangler dev --port 8788`), so
 * `/api` is proxied to it and the client keeps using same-origin URLs.
 */
const WORKER_DEV_ORIGIN = process.env.WORKER_DEV_ORIGIN ?? 'http://127.0.0.1:8788';

export default defineConfig({
  build: {
    target: 'es2022',
    sourcemap: true,
  },
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: WORKER_DEV_ORIGIN,
        changeOrigin: false,
      },
    },
  },
  preview: {
    port: 4173,
  },
});
