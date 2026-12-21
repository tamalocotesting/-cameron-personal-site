import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { serviceWorker } from './build/sw-plugin.ts';

// The app is plain files after building (dist/), served by the Cloudflare Worker.
export default defineConfig({
  root: 'src/app',
  publicDir: '../../public',
  plugins: [react(), serviceWorker()],
  build: {
    outDir: '../../dist',
    emptyOutDir: true,
    sourcemap: false,
    target: ['safari15', 'chrome100', 'firefox100'],
    // One file the phone caches once; about 160 KB over the network
    chunkSizeWarningLimit: 800,
  },
  server: {
    proxy: { '/api': 'http://localhost:8787' },
  },
});
