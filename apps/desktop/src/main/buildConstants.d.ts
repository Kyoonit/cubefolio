// Constants replaced at build time by electron.vite.config.ts (`define`).

/** Built with `electron-vite build --mode e2e`: the engine is the test entry point (fake agent). */
declare const __MAS_E2E__: boolean
/** Built by `electron-vite dev`: the window may be served by Vite's development server. */
declare const __MAS_DEV__: boolean
/**
 * A local test of the updates (MAS_UPDATE_TEST_CONFIG at build time, wave 10): test keys and a
 * feed on this computer in place of the release ones; null in every other build. Never published.
 * Checked by apps/desktop/src/main/updater/channels.ts before use.
 */
declare const __MAS_UPDATE_TEST__: unknown
