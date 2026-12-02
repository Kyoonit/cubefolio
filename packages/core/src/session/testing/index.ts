// Test doubles of the engine, imported as @mas/core/testing: by the tests, and by the test entry
// point of the desktop engine (apps/desktop/src/engine/testing/, npm run test:e2e). Never by
// production code: src/index.ts does not export them and the desktop lint refuses the import
// outside that entry point.
export * from './fakeAgent.ts'
export * from './fakeGame.ts'
export * from './syntheticImages.ts'
export * from './syntheticClientJar.ts'
