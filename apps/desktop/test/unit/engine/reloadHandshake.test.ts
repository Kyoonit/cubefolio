// D-247 (audit): the engine itself decides whether it can restart on other capture agents. The main
// process sees an operation only once its first event arrives; the engine sees every request it is
// answering. `reload` stops it only when nothing runs; otherwise it answers `reload-refused` and keeps
// working, so a generation asked for just as a pack finishes installing is never cut.
import { describe, expect, it } from 'vitest'
import { startTestEngine } from './engineHarness.ts'

describe('the reload handshake of the engine', () => {
  it('stops an idle engine as a shutdown would', async () => {
    const test = await startTestEngine()
    test.send({ type: 'reload', graceMs: 1000 })
    await test.until(() => test.control.some((message) => message.type === 'stopped'), 5000, 'stopped')
    expect(test.control.map((message) => message.type)).toEqual(['stopped'])
    expect(test.engine.state).toBe('stopped')
  })

  it('refuses while a request is being answered, and answers the request', async () => {
    const test = await startTestEngine()
    const status = test.call('library.status', {})
    test.send({ type: 'reload', graceMs: 1000 })
    expect(test.control.map((message) => message.type)).toEqual(['reload-refused'])
    expect(String(test.control[0]?.reason)).toMatch(/request/)
    expect(test.engine.state).toBe('ready')
    expect((await status).state).toBeDefined()
  })

  it('refuses while an operation runs, then accepts once it ended', async () => {
    const test = await startTestEngine({ prepareDelayMs: 400 })
    await test.newCollection('busy')
    const { operationId } = await test.call('collections.generate', { id: 'busy' })
    test.send({ type: 'reload', graceMs: 1000 })
    expect(test.control.map((message) => message.type)).toEqual(['reload-refused'])
    expect(String(test.control[0]?.reason)).toMatch(/operation/)
    expect(test.engine.state).toBe('ready')
    expect((await test.finished(operationId)).state).toBe('succeeded')

    test.send({ type: 'reload', graceMs: 1000 })
    await test.until(() => test.control.some((message) => message.type === 'stopped'), 5000, 'stopped')
    expect(test.engine.state).toBe('stopped')
  })

  it('answers engine-unavailable to a request that arrives after an accepted reload', async () => {
    const test = await startTestEngine()
    test.send({ type: 'reload', graceMs: 1000 })
    const refusal = await test.refusal('library.status', {})
    expect(refusal.code).toBe('engine-unavailable')
  })
})
