import { resolve } from 'path';
import { defineConfig } from 'vite';

export default defineConfig({
  build: {
    rollupOptions: {
      input: {
        main: resolve(import.meta.dirname, 'index.html'),
        catalog: resolve(import.meta.dirname, 'catalog.html'),
        map: resolve(import.meta.dirname, 'map.html'),
        studio: resolve(import.meta.dirname, 'studio.html'),
      },
    },
  },
});
