import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';

export default defineConfig({
  plugins: [vue()],
  server: { port: 5281, proxy: { '/api': 'http://127.0.0.1:5280' } },
  build: { outDir: 'dist', chunkSizeWarningLimit: 2000 },
});
