// Layout checks (D-138): the development pages of the window on the simulated engine, served by Vite,
// driven in the installed Microsoft Edge (no browser download, no Electron, no game data).
import { defineConfig } from '@playwright/test'

const PORT = Number(process.env['MAS_LAYOUT_PORT'] ?? 5237)

export default defineConfig({
  testDir: 'apps/desktop/test/layout',
  testMatch: '**/*.spec.ts',
  outputDir: 'test-results/playwright',
  fullyParallel: true,
  workers: 4,
  timeout: 120_000,
  reporter: [['line']],
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    channel: 'msedge',
    viewport: { width: 1280, height: 900 },
    colorScheme: 'dark',
  },
  webServer: {
    command: 'npx vite --config apps/desktop/vite.layout.config.ts',
    url: `http://127.0.0.1:${PORT}/dev/components.html`,
    reuseExistingServer: false,
    timeout: 120_000,
    stdout: 'ignore',
    stderr: 'pipe',
  },
})
