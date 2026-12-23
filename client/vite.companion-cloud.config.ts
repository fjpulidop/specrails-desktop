/**
 * Companion's script for reading the projects through the cloud (`src/companion-cloud/`): one file, with nothing
 * to bring at run time. `npm run build:companion-cloud -- <folder>` in the root builds it and takes it to a folder.
 */
import { defineConfig } from 'vite'
import { resolve } from 'node:path'
import { CLOUD_PAGE, serverInThePage } from './vite.server-in-page'

export default defineConfig({
  plugins: [serverInThePage(CLOUD_PAGE)],
  publicDir: false,
  define: { 'process.env.NODE_ENV': JSON.stringify('production') },
  build: {
    target: 'es2022',
    outDir: 'dist-companion-cloud',
    emptyOutDir: true,
    lib: { entry: resolve(import.meta.dirname, 'src/companion-cloud/index.ts'), formats: ['iife'], name: 'specrailsCloudScript', fileName: () => 'companion-cloud.js' },
  },
})
