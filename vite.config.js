import { resolve } from 'path';
import { readFileSync } from 'fs';
import { execSync } from 'child_process';
import { defineConfig } from 'vite';

function getBuildTag() {
  let pkgVer = '0.3.0';
  try {
    const pkg = JSON.parse(readFileSync(resolve(import.meta.dirname, 'package.json'), 'utf8'));
    if (pkg.version) pkgVer = pkg.version;
  } catch { /* ignore */ }

  let sha = (process.env.VERCEL_GIT_COMMIT_SHA || '').slice(0, 7);
  if (!sha) {
    try {
      sha = execSync('git rev-parse --short HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
    } catch {
      sha = 'dev';
    }
  }
  return `v${pkgVer} · ${sha}`;
}

export default defineConfig({
  define: {
    __STUDIO_BUILD__: JSON.stringify(getBuildTag()),
  },
  build: {
    rollupOptions: {
      input: {
        main: resolve(import.meta.dirname, 'index.html'),
        catalog: resolve(import.meta.dirname, 'catalog.html'),
        studio: resolve(import.meta.dirname, 'studio.html'),
        sketch3d: resolve(import.meta.dirname, 'sketch3d.html'),
        colabFactory: resolve(import.meta.dirname, 'colab-factory.html'),
        acuarela3d: resolve(import.meta.dirname, 'acuarela3d.html'),
        trazo3d: resolve(import.meta.dirname, 'trazo3d.html'),
      },
    },
  },
});
