/**
 * The web demo (`npm run build:demo`): the app itself, with `demo-entry.tsx` in the place of the server.
 *
 * Each Desktop release carries this build as `specrails-desktop-web-demo.tar.gz`; specrails-web takes the
 * latest one and serves it at /desktop-demo/, inside the frames of its demos and films.
 */

import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { resolve } from 'node:path'
import { sceneList } from './vite.scene-list'
import { DEMO_PAGE, serverInThePage } from './vite.server-in-page'

export default defineConfig({
  plugins: [serverInThePage(DEMO_PAGE), tailwindcss(), react(), sceneList()],
  define: {
    // Empty WS URL — WebSocket is mocked in demo-entry.tsx
    __WS_URL__: JSON.stringify(''),
    // The app's browser is a Chromium that its server starts: a page cannot, so it is not offered.
    'import.meta.env.VITE_FEATURE_BROWSER_CAPTURE': JSON.stringify('false'),
  },
  base: '/desktop-demo/',
  build: {
    outDir: 'dist-demo',
    emptyOutDir: true,
    rollupOptions: {
      input: {
        // Use demo.html which points to demo-entry.tsx instead of main.tsx
        main: resolve(__dirname, 'demo.html'),
      },
      // The documentation is read one language at a time, when somebody opens it: a file for each one.
      output: { codeSplitting: { groups: [{ test: /\/docs\/guide\//, name: (id: string) => `guide-${id.split('/docs/guide/')[1]!.split('/')[0]}` }] } },
    },
  },
})
