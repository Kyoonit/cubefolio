// Build of the desktop application (wave 07, section 6.2): three Electron targets plus the engine.
//   main      out/main/index.js (main process) and out/main/engine.js (engine, utilityProcess);
//             `--mode e2e` builds the engine from its test entry point (fake agent)
//   preload   out/preload/index.cjs, CommonJS for the sandbox, electron and the IPC channels only
//   renderer  out/renderer from src/renderer/index.html (React, Tailwind); in development Vite also
//             serves src/renderer/dev/components.html and dev/app.html, never part of the
//             production build
// `--mode e2e` writes to out-e2e/ instead (main, preload, renderer and a package.json, so that
// `electron out-e2e` runs it): the test build never replaces the production one in out/.
// @mas/contracts and @mas/core are TypeScript sources of the workspace: bundled, not externalized,
// together with their dependencies (zod, @xmcl/core, yauzl), so out/ needs no node_modules.
import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'electron-vite'
import type { Plugin } from 'vite'
import { DEVELOPMENT_CSP, readCsp, replaceCsp } from './src/main/contentSecurityPolicy.ts'

const root = path.dirname(fileURLToPath(import.meta.url))
const at = (file: string) => path.resolve(root, file)

/** In development only, the page's policy is loosened for Vite's module reloading. */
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

/**
 * The test build is an application folder of its own: its package.json gives Electron the name,
 * the version (app.getVersion(), written into the manifests) and the entry of apps/desktop.
 */
function e2ePackage(outDir: string): Plugin {
  return {
    name: 'mas-e2e-package',
    apply: 'build',
    closeBundle() {
      const own = JSON.parse(readFileSync(at('package.json'), 'utf8')) as { name: string; version: string }
      const manifest = { name: own.name, version: own.version, private: true, type: 'module', main: './main/index.js' }
      writeFileSync(
        path.join(outDir, 'package.json'),
        `${JSON.stringify(manifest, null, 2)}
`,
      )
    },
  }
}

/**
 * A local test of the updates (wave 10, scripts/release/): MAS_UPDATE_TEST_CONFIG names a JSON file
 * { "publicKeys": [base64…], "feedUrl": "http://127.0.0.1:<port>/" } whose keys and feed are built
 * into the application in place of the release ones. Such a build is marked in build-info.json and
 * never published (scripts/release/verify.mjs refuses it). Read at build time only.
 */
function updateTestConfig(): string {
  const file = process.env['MAS_UPDATE_TEST_CONFIG']
  if (file === undefined || file === '') return 'null'
  return JSON.stringify(JSON.parse(readFileSync(file, 'utf8')))
}

export default defineConfig(({ command, mode }) => {
  const e2e = mode === 'e2e'
  const outDir = at(e2e ? 'out-e2e' : 'out')
  const constants = {
    __MAS_E2E__: JSON.stringify(e2e),
    __MAS_DEV__: JSON.stringify(command === 'serve'),
    __MAS_UPDATE_TEST__: updateTestConfig(),
  }
  return {
    main: {
      define: constants,
      plugins: e2e ? [e2ePackage(outDir)] : [],
      build: {
        outDir: path.join(outDir, 'main'),
        externalizeDeps: false,
        rollupOptions: {
          input: {
            index: at('src/main/index.ts'),
            engine: at(e2e ? 'src/engine/testing/index.ts' : 'src/engine/index.ts'),
          },
          output: { entryFileNames: '[name].js', chunkFileNames: 'chunks/[name]-[hash].js' },
        },
      },
    },
    preload: {
      build: {
        outDir: path.join(outDir, 'preload'),
        externalizeDeps: false,
        rollupOptions: {
          input: { index: at('src/preload/index.ts') },
          output: { format: 'cjs', entryFileNames: '[name].cjs' },
        },
      },
    },
    renderer: {
      root: at('src/renderer'),
      define: constants,
      plugins: [react(), tailwindcss(), developmentCsp()],
      build: {
        outDir: path.join(outDir, 'renderer'),
        rollupOptions: { input: { index: at('src/renderer/index.html') } },
      },
    },
  }
})
