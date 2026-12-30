import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import { tanstackStart } from '@tanstack/react-start/plugin/vite'
import { nitro } from 'nitro/vite'
import viteReact from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// Security headers of every response. HSTS is ignored by browsers over plain HTTP.
const securityHeaders = {
  'X-Frame-Options': 'DENY',
  'Content-Security-Policy': "frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Strict-Transport-Security': 'max-age=31536000',
}

export default defineConfig({
  server: { port: 3000 },
  resolve: { tsconfigPaths: true },
  plugins: [
    tanstackStart(),
    // Nitro v3 doesn't scan server/ by default (serverDir: false): the startup plugin is registered manually.
    nitro({
      plugins: ['./server/plugins/startup.ts'],
      compressPublicAssets: true, // built JS and CSS get .br and .gz copies; dynamic HTML is left to the proxy
      // The documentation site, if it was built with DOCS_BASE=/docs before this build (README); without it there is no /docs.
      publicAssets: [{ baseURL: '/docs', dir: fileURLToPath(new URL('docs-site/dist', import.meta.url)), fallthrough: true }], // a wrong address gets the app's not-found page
      routeRules: {
        '/**': { headers: securityHeaders },
        '/reset-password': { headers: { 'Referrer-Policy': 'no-referrer' } }, // the URL carries the recovery token
        // Public pages: nothing cached (a suspension or the switch applies at once), nothing indexed; survey links carry a token.
        '/r/**': { headers: { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex', 'Referrer-Policy': 'no-referrer' } },
      },
    }),
    viteReact(),
    tailwindcss(),
  ],
})
