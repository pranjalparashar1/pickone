import { cloudflare } from '@cloudflare/vite-plugin'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// Production (Cloudflare Pages) serves the site from the root, so assets use absolute paths.
// The GitHub Pages testing site lives at /pickone/, so its workflow (staging.yml) builds with
// BASE_PATH=/pickone/. Anything that builds a URL by hand must start from import.meta.env.BASE_URL.
// The Cloudflare plugin runs the Worker locally for `npm run dev` and `npm run preview`,
// and writes the deploy config next to the build in dist/. Vitest runs without it: the tests are plain Node tests.
export default defineConfig({
  base: process.env.BASE_PATH || '/',
  plugins: [react(), ...(process.env.VITEST ? [] : [cloudflare()])],
})
