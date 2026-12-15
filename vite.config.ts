import { cloudflare } from '@cloudflare/vite-plugin'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// The site is served from the root of a Cloudflare Worker, so assets use absolute paths.
// The Cloudflare plugin runs the Worker locally for `npm run dev` and `npm run preview`,
// and writes the deploy config next to the build in dist/.
export default defineConfig({
  base: '/',
  plugins: [react(), cloudflare()],
})
