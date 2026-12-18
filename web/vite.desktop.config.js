// The libre.show desktop app's window, built from the same code as libre.show: `npm run build:desktop`.
// The desktop app (the SyncShow repository) copies dist-desktop into its assets and serves it itself.
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { fileURLToPath } from 'node:url'

const here = path => fileURLToPath(new URL(path, import.meta.url))
export default defineConfig({
  root: here('./desktop'),
  envDir: here('.'),
  publicDir: here('./show/public'),
  plugins: [react()],
  build: { outDir: here('./dist-desktop'), emptyOutDir: true, modulePreload: { polyfill: false } },
  server: { port: 5176, strictPort: true, fs: { allow: [here('.')] } },
})
