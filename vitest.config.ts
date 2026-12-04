// Unit tests (D-138): pure logic of the contracts, the core, the SDK and the command line (wave
// U3), the desktop application and the repository scripts (scripts/test, wave U2), under plain Node. The layout checks in a browser are
// Playwright's (playwright.config.ts), never Vitest's.
import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    environment: 'node',
    include: [
      'packages/contracts/test/**/*.test.ts',
      'packages/core/test/**/*.test.ts',
      'packages/sdk/test/**/*.test.ts',
      'packages/cli/test/**/*.test.ts',
      'apps/desktop/test/unit/**/*.test.ts',
      'scripts/test/**/*.test.ts',
    ],
    passWithNoTests: true,
  },
})
