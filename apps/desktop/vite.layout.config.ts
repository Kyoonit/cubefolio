// Vite server of the layout checks (playwright.config.ts): only the development pages of the window,
// dev/components.html and dev/app.html, with the plugins and constants of the renderer in
// electron.vite.config.ts (React, Tailwind, the development policy, __MAS_DEV__ true).
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'
import { DEVELOPMENT_CSP, readCsp, replaceCsp } from './src/main/contentSecurityPolicy.ts'

const root = path.dirname(fileURLToPath(import.meta.url))

function developmentCsp(): Plugin {
  return {
    name: 'mas-development-csp',
    apply: 'serve',
    transformIndexHtml(html) {
      if (readCsp(html) !== null) return replaceCsp(html, DEVELOPMENT_CSP)
      return [
        {
          tag: 'meta',
          attrs: { 'http-equiv': 'Content-Security-Policy', content: DEVELOPMENT_CSP },
          injectTo: 'head-prepend',
        },
      ]
    },
  }
}

export default defineConfig({
  root: path.resolve(root, 'src/renderer'),
  define: {
    __MAS_E2E__: JSON.stringify(false),
    __MAS_DEV__: JSON.stringify(true),
    __MAS_UPDATE_TEST__: 'null',
  },
  plugins: [react(), tailwindcss(), developmentCsp()],
  server: { host: '127.0.0.1', port: Number(process.env['MAS_LAYOUT_PORT'] ?? 5237), strictPort: true },
  cacheDir: path.resolve(root, '../../node_modules/.vite-layout'),
})
