import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// Relative base so the build works at any path, including
// https://<user>.github.io/pickone/ on GitHub Pages.
export default defineConfig({
  base: './',
  plugins: [react()],
})
