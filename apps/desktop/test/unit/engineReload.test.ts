// D-247: the engine restarts on other capture agents. It is asked to stop (reload: as a shutdown at
// quit, but only when nothing runs), a new process receives the new agents folder, and the window sees
// starting then ready: never a crash. A request in flight, or the engine's own refusal, keeps it.
import { describe, expect, it } from 'vitest'
import type { EngineInbound } from '@mas/contracts/ipc'
import { EngineHost, type EngineChild } from '../../src/main/engineHost.ts'

interface FakeChild extends EngineChild {
  readonly received: EngineInbound[]
  send(message: unknown): void
  exit(code: number): void
  killed: boolean
}

function fakeChild(onShutdown: (child: FakeChild) => void): FakeChild {
  let messageListener: (message: unknown) => void = () => undefined
  let exitListener: (code: number) => void = () => undefined
  const child: FakeChild = {
    received: [],
    killed: false,
    postMessage(message) {
      child.received.push(message)
      if (message.type === 'init') queueMicrotask(() => child.send({ type: 'ready' }))
      if (message.type === 'shutdown' || message.type === 'reload') onShutdown(child)
    },
    onMessage: (listener) => void (messageListener = listener),
    onExit: (listener) => void (exitListener = listener),
    kill() {
      child.killed = true
      queueMicrotask(() => child.exit(1))
    },
    send: (message) => messageListener(message),
    exit: (code) => exitListener(code),
  }
  return child
}

async function settle(): Promise<void> {
  for (let i = 0; i < 5; i++) await new Promise((done) => setTimeout(done, 0))
}

function hostWith(onShutdown: (child: FakeChild) => void) {
  const children: FakeChild[] = []
  const states: string[] = []
  const host = new EngineHost({
    fork: () => {
      const child = fakeChild(onShutdown)
      children.push(child)
      return child
    },
    init: { appVersion: '1.0.0-beta.5', agentsDir: 'C:/bundled/agents', testMode: false },
    emit: (event, payload) => {
      if (event === 'engine.status') states.push((payload as { state: string }).state)
    },
  })
  return { host, children, states }
}

describe('EngineHost.reload', () => {
  it('stops the engine cleanly and starts it again on the new agents folder, without a crash', async () => {
    const { host, children, states } = hostWith((child) => queueMicrotask(() => child.exit(0)))
    host.start()
    await settle()
    expect(host.status().state).toBe('ready')
    const restarts = host.status().restarts

    const agents = {
      agentsDir: 'D:/data/agent-packs/1.0.0-beta.5/2026-12-10T09-30-00-000Z',
      agentsSha256: 'a'.repeat(64),
    }
    expect(await host.reload(agents, 1000)).toBe(true)
    await settle()
    expect(children).toHaveLength(2)
    expect(children[0]?.received.map((message) => message.type)).toEqual(['init', 'reload'])
    expect(children[1]?.received[0]).toMatchObject({
      type: 'init',
      agentsDir: 'D:/data/agent-packs/1.0.0-beta.5/2026-12-10T09-30-00-000Z',
      agentsSha256: 'a'.repeat(64),
      appVersion: '1.0.0-beta.5',
    })
    expect(host.init().agentsDir).toBe('D:/data/agent-packs/1.0.0-beta.5/2026-12-10T09-30-00-000Z')
    expect(host.status()).toMatchObject({ state: 'ready', restarts })
    expect(states).not.toContain('crashed')
    expect(states).not.toContain('restarting')
    expect(states.slice(-2)).toEqual(['starting', 'ready'])
  })

  it('kills an engine that does not stop in time, then starts the new one', async () => {
    const { host, children } = hostWith(() => undefined)
    host.start()
    await settle()
    const reloaded = host.reload({ agentsDir: 'D:/pack' }, 10)
    expect(await reloaded).toBe(true)
    expect(children[0]?.killed).toBe(true)
    await settle()
    expect(host.status().state).toBe('ready')
  })

  it('refuses while a request is in flight, without asking the engine', async () => {
    const { host, children } = hostWith((child) => queueMicrotask(() => child.exit(0)))
    host.start()
    await settle()
    const status = host.request('library.status', {})
    expect(await host.reload({ agentsDir: 'D:/pack' }, 10)).toBe(false)
    expect(children).toHaveLength(1)
    expect(children[0]?.received.map((message) => message.type)).toEqual(['init', 'request'])
    expect(host.status().state).toBe('ready')
    expect(host.init().agentsDir).toBe('C:/bundled/agents')
    const id = (children[0]?.received[1] as { request: { id: string } }).request.id
    children[0]?.send({ type: 'response', response: { id, ok: true, result: { state: 'absent' } } })
    await status
  })

  it('keeps the engine when it refuses the reload', async () => {
    const { host, children, states } = hostWith((child) =>
      queueMicrotask(() => child.send({ type: 'reload-refused', reason: 'an operation runs' })),
    )
    host.start()
    await settle()
    const before = states.length
    expect(await host.reload({ agentsDir: 'D:/pack' }, 1000)).toBe(false)
    await settle()
    expect(children).toHaveLength(1)
    expect(children[0]?.killed).toBe(false)
    expect(host.status().state).toBe('ready')
    expect(states.slice(before)).toEqual([])
    expect(host.init().agentsDir).toBe('C:/bundled/agents')
  })

  it('does nothing unless the engine is ready', async () => {
    const { host } = hostWith((child) => queueMicrotask(() => child.exit(0)))
    expect(await host.reload({ agentsDir: 'D:/pack' }, 10)).toBe(false)
    host.start()
    expect(await host.reload({ agentsDir: 'D:/pack' }, 10)).toBe(false)
  })
})
