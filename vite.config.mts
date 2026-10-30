import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  // Rutas relativas para que dist/index.html funcione con file:// dentro de Electron.
  base: './',
  plugins: [react(), tailwindcss()],
  server: {
    host: '127.0.0.1',
    port: 3100,
    strictPort: true,
  },
  build: {
    target: 'chrome140',
    chunkSizeWarningLimit: 1200,
  },
});
