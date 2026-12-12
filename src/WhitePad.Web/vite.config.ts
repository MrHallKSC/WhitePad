import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// App version from the repo's VERSION file (see CLAUDE.md, "Versioning"), and
// the commit it was built from (CI passes it in; locally ask git).
const versionFile = fileURLToPath(new URL('../../VERSION', import.meta.url));
const appVersion = process.env.WHITEPAD_VERSION ?? readFileSync(versionFile, 'utf8').trim();

function buildCommit(): string {
  const fromEnv = process.env.WHITEPAD_BUILD_SHA;
  if (fromEnv) return fromEnv.slice(0, 7);
  try {
    return execSync('git rev-parse --short HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
  } catch {
    return '';
  }
}

export default defineConfig({
  plugins: [react()],
  define: {
    __APP_VERSION__: JSON.stringify(appVersion),
    __APP_BUILD_COMMIT__: JSON.stringify(buildCommit()),
    __APP_BUILD_TIME__: JSON.stringify(new Date().toISOString()),
  },
  build: {
    outDir: '../WhitePad.Server/wwwroot',
    emptyOutDir: true,
  },
  server: {
    proxy: {
      '/hub': {
        target: 'https://localhost:5001',
        changeOrigin: true,
        secure: false,
        ws: true,
      },
      '/api': { target: 'https://localhost:5001', changeOrigin: true, secure: false },
      '/health': { target: 'https://localhost:5001', changeOrigin: true, secure: false },
    },
  },
});
