import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  test: { environment: 'happy-dom', setupFiles: ['./src/test-setup.js'], globals: false, include: ['src/**/*.test.{js,jsx}'] },
})
