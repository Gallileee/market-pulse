import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig(({ command, isPreview }) => ({
  plugins: [react()],
  // GitHub Pages serves the site from /market-pulse/, and so does the preview of the build; the dev server stays at /.
  base: command === 'build' || isPreview ? '/market-pulse/' : '/',
}))
