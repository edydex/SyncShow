// libre.show, built from the same code as the libre.church app: `npm run dev:show`, `npm run build:show`.
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { fileURLToPath } from 'node:url'

const here = path => fileURLToPath(new URL(path, import.meta.url))
export default defineConfig({
  root: here('./show'),
  envDir: here('.'),
  plugins: [react()],
  build: { outDir: here('./dist-show'), emptyOutDir: true },
  server: { port: 5175, strictPort: true, fs: { allow: [here('.')] } },
})
