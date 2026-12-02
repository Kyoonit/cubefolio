// TEST CODE ONLY (I-1): a fake capture agent that speaks MAP over a real TCP connection, so that the
// session logic can be tested without Minecraft. Never imported by production code, never exported
// by src/index.ts (docs/AGENT_PROTOCOL.md, section 8).
import { mkdirSync, renameSync, writeFileSync } from 'node:fs'
import { connect, type Socket } from 'node:net'
import { dirname, join } from 'node:path'
import {
  INVENTORY_CHUNK_MAX_ENTRIES,
  MAX_OUTSTANDING_JOBS,
  PROTOCOL_VERSION,
  decodeMessage,
  encodeMessage,
  type InventoryEntry,
  type MessageOf,
  type MessageType,
  type ProtocolMessage,
  type RenderFailureCode,
} from '@mas/contracts'
import type { HelloBody, RenderBody } from '../types.ts'
import { encodeTestPng, iconImage, testContentBox, testPixelHash, type TestImage } from './syntheticImages.ts'

export const FAKE_AGENT_SCENARIOS = [
  /** hello, welcome, ready, heartbeats, bye on shutdown. */
  'normal',
  /** Like normal, but stops sending anything once ready. */
  'silent',
  /** Cuts the connection once ready, as a crashing game would. */
  'crash',
  /** Presents a wrong token. */
  'bad-token',
  /** Only speaks protocol versions the engine does not know. */
  'incompatible-protocol',
  /** Connects and hangs up before its hello. */
  'close-during-startup',
  /** Heartbeats forever but never sends ready. */
  'no-ready',
  /** Normal, but never answers shutdown. */
  'ignore-shutdown',
  /** Sends a fatal error after welcome. */
  'error-fatal',
] as const
export type FakeAgentScenario = (typeof FAKE_AGENT_SCENARIOS)[number]

/** How the fake agent answers one render job (wave 03). */
export type FakeRenderAnswer =
  /** Writes the image (default: iconImage(size)) and answers rendered; pixelHash can lie. */
  | {
      readonly kind: 'image'
      readonly image?: TestImage
      readonly warnings?: readonly string[]
      readonly pixelHash?: string
      /** Announce this file instead of render.out (the image is still written to render.out). */
      readonly file?: string
      /** Announced scale.pixelsPerBlock. Default: size for icons, the fake framing for the others. */
      readonly pixelsPerBlock?: number
    }
  | { readonly kind: 'failed'; readonly code: RenderFailureCode; readonly message?: string }
  /** The game crashes while it renders this job. */
  | { readonly kind: 'crash' }
  /** The render thread hangs: no answer ever, heartbeats go on. */
  | { readonly kind: 'hang' }
  /** The agent refuses the render line with a non-fatal error naming it in re. */
  | { readonly kind: 'refuse' }
export type FakeRenderer = (job: RenderBody) => FakeRenderAnswer

export const FAKE_ENUMERATION_MODES = ['normal', 'error', 'out-of-order', 'silent', 'crash'] as const
export type FakeEnumerationMode = (typeof FAKE_ENUMERATION_MODES)[number]

/** What the fake agent lists and how it renders (wave 03). */
export interface FakeAgentBehaviour {
  /** Entries of every enumeration. Default: FAKE_ENTRIES. */
  readonly entries?: readonly InventoryEntry[]
  /** Entries per inventory chunk. Default: INVENTORY_CHUNK_MAX_ENTRIES. */
  readonly chunkSize?: number
  readonly enumeration?: FakeEnumerationMode
  readonly renderer?: FakeRenderer
  /** Time spent on each job, one job at a time. Default: 1 ms. */
  readonly renderDelayMs?: number
  readonly capabilities?: Partial<HelloBody['capabilities']>
}

/** An entry as the enumeration lists it, with test defaults. */
export function fakeEntry(
  fields: Pick<InventoryEntry, 'kind' | 'id'> & Partial<Omit<InventoryEntry, 'creative'>> & { order?: number | null },
): InventoryEntry {
  const { order = null, ...rest } = fields
  const path = fields.id.slice(fields.id.indexOf(':') + 1)
  return {
    variant: null,
    variantProps: {},
    isBlock: fields.kind === 'block',
    names: { en_us: path },
    creative: { in: order !== null, tabs: order === null ? [] : ['minecraft:test'], order },
    maxStackSize: fields.kind === 'item' ? 64 : 0,
    traits: [],
    legacy: null,
    codeDriven: false,
    renderHints: {},
    data: { id: fields.id, variant: fields.variant ?? null },
    entity: null,
    ...rest,
  }
}

/** A small catalog: items (one with two variants, one outside the creative inventory) and blocks. */
export const FAKE_ENTRIES: readonly InventoryEntry[] = [
  fakeEntry({ kind: 'item', id: 'minecraft:stone', isBlock: true, order: 1 }),
  fakeEntry({ kind: 'item', id: 'minecraft:diamond', order: 5 }),
  fakeEntry({ kind: 'item', id: 'minecraft:potion', variant: 'swiftness', order: 11 }),
  fakeEntry({ kind: 'item', id: 'minecraft:potion', variant: 'healing', order: 10 }),
  fakeEntry({ kind: 'item', id: 'minecraft:debug_stick', order: null }),
  fakeEntry({ kind: 'block', id: 'minecraft:oak_door', variant: 'open' }),
  fakeEntry({ kind: 'block', id: 'minecraft:oak_door', variant: 'closed' }),
  fakeEntry({ kind: 'block', id: 'minecraft:water' }),
]

/** How the fake agent draws an entity (wave 04): carried in the entry's `data`, sent back in `render`. */
export interface FakeEntityLook {
  /** Colour of the fake silhouette; two variants of the same colour give the same image. */
  readonly rgb: readonly [number, number, number]
  /** Height of the entity in blocks: a fitted portrait announces (size − 2·padding) / extent. */
  readonly extent: number
  /** Answers `failed` `empty_render`, as a marker or an area effect cloud does. */
  readonly noVisual?: boolean
  /** Listed only when the enumeration asks for babies (entityVariants.includeBabies). */
  readonly baby?: boolean
}

/** An entity entry with the look the fake agent draws for it. */
export function fakeEntityEntry(
  fields: {
    id: string
    variant?: string | null
    group?: NonNullable<InventoryEntry['entity']>['group']
  } & FakeEntityLook,
): InventoryEntry {
  const { id, variant = null, group = 'monster', ...look } = fields
  return fakeEntry({
    kind: 'entity',
    id,
    variant,
    variantProps: variant === null ? {} : { variant },
    maxStackSize: 0,
    codeDriven: true,
    data: { id, variant, look: { ...look, rgb: [...look.rgb] } },
    entity: { group, spawnable: true },
  })
}

/**
 * Entities of the fake game: a zombie, a ghast (the largest, 4 blocks), three sheep of which white
 * and silver look the same (identical variants), two slime sizes of the same look (same pixels in
 * fit mode, but another scale), a baby zombie (listed with includeBabies) and a marker (no visual).
 */
export const FAKE_ENTITY_ENTRIES: readonly InventoryEntry[] = [
  fakeEntityEntry({ id: 'minecraft:zombie', rgb: [60, 140, 70], extent: 2 }),
  fakeEntityEntry({ id: 'minecraft:zombie', variant: 'baby', rgb: [70, 150, 80], extent: 1, baby: true }),
  fakeEntityEntry({ id: 'minecraft:ghast', rgb: [230, 230, 230], extent: 4 }),
  fakeEntityEntry({ id: 'minecraft:sheep', variant: 'white', rgb: [240, 240, 240], extent: 1.3, group: 'animal' }),
  fakeEntityEntry({ id: 'minecraft:sheep', variant: 'silver', rgb: [240, 240, 240], extent: 1.3, group: 'animal' }),
  fakeEntityEntry({ id: 'minecraft:sheep', variant: 'red', rgb: [180, 40, 40], extent: 1.3, group: 'animal' }),
  fakeEntityEntry({ id: 'minecraft:slime', variant: 'size_1', rgb: [90, 200, 90], extent: 0.5 }),
  fakeEntityEntry({ id: 'minecraft:slime', variant: 'size_2', rgb: [90, 200, 90], extent: 1 }),
  fakeEntityEntry({ id: 'minecraft:marker', rgb: [0, 0, 0], extent: 1, noVisual: true, group: 'other' }),
]

const CAMERA_TINT: Readonly<Record<RenderBody['camera'], number>> = { default: 0, front: 40, side: 80, back: 120 }

function lookOf(body: RenderBody): FakeEntityLook | null {
  const look = body.target.data.look as FakeEntityLook | undefined
  return look !== undefined && Array.isArray(look.rgb) && typeof look.extent === 'number' ? look : null
}

/**
 * The fake portrait of an entity job: a square of the entity's colour (tinted by the camera),
 * centred. Fitted, it fills the image minus the padding; at a fixed scale it is extent × ppb pixels,
 * and a square larger than the image answers `clipped`.
 */
export function fakeEntityAnswer(body: RenderBody): FakeRenderAnswer {
  const look = lookOf(body)
  if (look === null) return { kind: 'failed', code: 'unknown_target', message: `${body.target.id} has no fake look` }
  if (look.noVisual === true) return { kind: 'failed', code: 'empty_render', message: 'the entity draws nothing' }
  const { size, padding } = body.canvas
  const fixed = body.scale?.pixelsPerBlock ?? null
  const span = fixed === null ? size - 2 * padding : Math.max(1, Math.round(fixed * look.extent))
  if (span > size - 2) {
    return { kind: 'failed', code: 'clipped', message: `${span} px do not fit in ${size} px` }
  }
  const low = Math.floor((size - span) / 2)
  const [r, g, b] = look.rgb
  const rgb = [r, g, (b + CAMERA_TINT[body.camera]) % 256] as const
  const data = new Uint8Array(size * size * 4)
  for (let y = low; y < low + span; y++) {
    for (let x = low; x < low + span; x++) data.set([...rgb, 255], (y * size + x) * 4)
  }
  return {
    kind: 'image',
    image: { width: size, height: size, data },
    pixelsPerBlock: fixed ?? (size - 2 * padding) / look.extent,
  }
}

export interface FakeAgentOptions extends FakeAgentBehaviour {
  readonly port: number
  readonly token: string
  readonly session: string
  /** Session folder where images are written (render.out is relative to it). */
  readonly outDir?: string
  readonly scenario?: FakeAgentScenario
  /** Interval of the heartbeats. Default: 30 ms (the real agent uses 2 s). */
  readonly heartbeatMs?: number
  /** Pause between welcome and ready. Default: 0. */
  readonly readyDelayMs?: number
  /** Raw lines sent right after the hello (to test refused lines). */
  readonly linesAfterHello?: readonly string[]
  /** The game this agent lives in should end: after a bye, a crash or a hang-up. */
  readonly onExit?: (how: 'bye' | 'crash' | 'hangup') => void
}

export interface FakeAgent {
  /** Messages received from the engine, decoded. */
  readonly received: readonly ProtocolMessage[]
  /** Jobs the agent started to render, in order. */
  readonly started: readonly string[]
  /** Resolves when the connection is over. */
  readonly closed: Promise<void>
  send<T extends MessageType>(type: T, body: MessageOf<T>['body'], re?: string | null): void
  sendRaw(text: string): void
  /** Drops the connection and every timer at once (the process was killed). */
  destroy(): void
}

function helloBody(
  token: string,
  protocol: readonly number[],
  capabilities: Partial<HelloBody['capabilities']> = {},
): HelloBody {
  return {
    token,
    protocol: [...protocol],
    agent: { family: 'fake', version: '0.0.0-test', renderRevision: 0 },
    game: { version: '0.0-test', loader: 'vanilla', javaVersion: '21' },
    gpu: { backend: 'opengl', vendor: 'fake', renderer: 'fake' },
    capabilities: {
      inventory: true,
      blockstate: true,
      entity: true,
      variants: true,
      hiddenWindow: true,
      directAlpha: false,
      maxCanvas: 4096,
      ...capabilities,
    },
  }
}

export function startFakeAgent(options: FakeAgentOptions): FakeAgent {
  const scenario = options.scenario ?? 'normal'
  const heartbeatMs = options.heartbeatMs ?? 30
  const received: ProtocolMessage[] = []
  const started: string[] = []
  let nextId = 0
  let heartbeat: NodeJS.Timeout | undefined
  const timers = new Set<NodeJS.Timeout>()
  const socket: Socket = connect({ host: '127.0.0.1', port: options.port })
  socket.setNoDelay(true)
  socket.on('error', () => undefined)
  const closed = new Promise<void>((resolve) => socket.once('close', () => resolve()))

  function stopHeartbeat() {
    if (heartbeat !== undefined) clearInterval(heartbeat)
    heartbeat = undefined
  }
  function stopTimers() {
    stopHeartbeat()
    for (const timer of timers) clearTimeout(timer)
    timers.clear()
  }
  void closed.then(stopTimers)
  function later(ms: number, run: () => void) {
    const timer = setTimeout(() => {
      timers.delete(timer)
      run()
    }, ms)
    timers.add(timer)
  }

  const send: FakeAgent['send'] = (type, body, re = null) => {
    if (!socket.writable) return
    const message = { v: PROTOCOL_VERSION, type, id: `a-${++nextId}`, re, body } as ProtocolMessage
    socket.write(`${encodeMessage(message)}\n`)
  }
  const sendRaw = (text: string) => {
    if (socket.writable) socket.write(`${text}\n`)
  }

  function startHeartbeat() {
    stopHeartbeat()
    heartbeat = setInterval(
      () =>
        send('heartbeat', {
          state: current === null ? 'idle' : 'rendering',
          job: current?.body.job ?? null,
          memoryMb: 512,
        }),
      heartbeatMs,
    )
  }

  // ----- enumeration and jobs (wave 03) ------------------------------------------------------------

  function crashNow() {
    stopTimers()
    socket.destroy()
    options.onExit?.('crash')
  }

  function enumerate(message: MessageOf<'enumerate'>) {
    const mode = options.enumeration ?? 'normal'
    if (mode === 'silent') return
    if (mode === 'crash') {
      later(5, crashNow)
      return
    }
    if (mode === 'error') {
      send(
        'error',
        { code: 'enumeration_failed', message: 'the fake registry could not be read', fatal: false },
        message.id,
      )
      return
    }
    const kinds = new Set(message.body.kinds)
    const babies = message.body.entityVariants?.includeBabies === true
    const entries = (options.entries ?? FAKE_ENTRIES).filter(
      (entry) =>
        kinds.has(entry.kind) &&
        (babies || entry.kind !== 'entity' || (entry.data.look as FakeEntityLook | undefined)?.baby !== true),
    )
    const size = Math.max(1, options.chunkSize ?? INVENTORY_CHUNK_MAX_ENTRIES)
    const chunks: InventoryEntry[][] = []
    for (let start = 0; start < entries.length; start += size) chunks.push(entries.slice(start, start + size))
    if (chunks.length === 0) chunks.push([])
    const order = chunks.map((_, index) => index)
    if (mode === 'out-of-order' && order.length > 1) order.reverse()
    for (const index of order) {
      send(
        'inventory',
        { entries: chunks[index] ?? [], chunk: index, lastChunk: index === chunks.length - 1 },
        message.id,
      )
    }
  }

  interface QueuedJob {
    readonly body: RenderBody
    readonly messageId: string
  }
  const queue: QueuedJob[] = []
  let current: QueuedJob | null = null

  function writeImage(out: string, image: TestImage) {
    if (options.outDir === undefined) throw new Error('the fake agent has no outDir')
    const target = join(options.outDir, ...out.split('/'))
    mkdirSync(dirname(target), { recursive: true })
    const temp = `${target}.${process.pid}.tmp`
    writeFileSync(temp, encodeTestPng(image))
    renameSync(temp, target)
  }

  /** Answers one job; false when the render thread is gone (crash) or stuck (hang). */
  function answer(job: QueuedJob): boolean {
    const { body } = job
    const drawn: FakeRenderAnswer = body.target.render === 'entity' ? fakeEntityAnswer(body) : { kind: 'image' }
    const given = options.renderer?.(body) ?? drawn
    // A renderer that only adds warnings or a file to an entity job keeps the fake portrait.
    const result: FakeRenderAnswer =
      given.kind === 'image' && given.image === undefined && drawn.kind === 'image' ? { ...drawn, ...given } : given
    switch (result.kind) {
      case 'crash':
        crashNow()
        return false
      case 'hang':
        return false
      case 'refuse':
        send('error', { code: 'invalid_body', message: `refused job ${body.job}`, fatal: false }, job.messageId)
        return true
      case 'failed':
        send('failed', { job: body.job, code: result.code, message: result.message ?? result.code, detail: null })
        return true
      case 'image': {
        const image = result.image ?? iconImage(body.canvas.size)
        writeImage(body.out, image)
        send('rendered', {
          job: body.job,
          file: result.file ?? body.out,
          width: image.width,
          height: image.height,
          contentBox: testContentBox(image) ?? { x: 0, y: 0, w: 1, h: 1 },
          pixelHash: result.pixelHash ?? testPixelHash(image),
          scale: { pixelsPerBlock: result.pixelsPerBlock ?? body.canvas.size },
          durationMs: options.renderDelayMs ?? 1,
          warnings: [...(result.warnings ?? [])],
        })
        return true
      }
    }
  }

  function work() {
    if (current !== null) return
    const next = queue.shift()
    if (next === undefined) return
    current = next
    started.push(next.body.job)
    later(options.renderDelayMs ?? 1, () => {
      if (!answer(next)) return
      current = null
      work()
    })
  }

  function onRender(message: MessageOf<'render'>) {
    const body = message.body
    if (queue.length + (current === null ? 0 : 1) >= MAX_OUTSTANDING_JOBS) {
      send('failed', { job: body.job, code: 'queue_full', message: 'the job queue is full', detail: null })
      return
    }
    queue.push({ body, messageId: message.id })
    work()
  }

  function onCancel(message: MessageOf<'cancel'>) {
    const listed = new Set(message.body.jobs)
    const kept: QueuedJob[] = []
    for (const job of queue.splice(0)) {
      if (message.body.all || listed.has(job.body.job)) {
        send('failed', { job: job.body.job, code: 'cancelled', message: 'cancelled before it started', detail: null })
      } else {
        kept.push(job)
      }
    }
    queue.push(...kept)
  }

  function sendReady() {
    send('log', { level: 'info', message: 'studio world ready (fake agent)' })
    send('ready', {
      registries: { items: 10, blocks: 10, entities: 5 },
      languages: ['en_us', 'fr_fr'],
      studio: { world: 'mas-studio', created: true },
    })
  }

  function onMessage(message: ProtocolMessage) {
    received.push(message)
    if (message.type === 'welcome') {
      if (scenario === 'error-fatal') {
        send('error', { code: 'studio_failed', message: 'the studio world could not be created', fatal: true })
        return
      }
      startHeartbeat()
      if (scenario === 'no-ready') return
      later(options.readyDelayMs ?? 0, () => {
        sendReady()
        if (scenario === 'silent') stopHeartbeat()
        if (scenario === 'crash') {
          // Some time after ready, so that the engine has seen it.
          later(80, () => {
            socket.destroy()
            options.onExit?.('crash')
          })
        }
      })
    } else if (message.type === 'enumerate') {
      enumerate(message)
    } else if (message.type === 'render') {
      onRender(message)
    } else if (message.type === 'cancel') {
      onCancel(message)
    } else if (message.type === 'shutdown') {
      if (scenario === 'ignore-shutdown' || scenario === 'silent') return
      stopHeartbeat()
      send('bye', { reason: 'shutdown requested' })
      socket.end()
      options.onExit?.('bye')
    }
  }

  let pending = ''
  socket.setEncoding('utf8')
  socket.on('data', (chunk: string) => {
    pending += chunk
    for (let feed = pending.indexOf('\n'); feed !== -1; feed = pending.indexOf('\n')) {
      const line = pending.slice(0, feed)
      pending = pending.slice(feed + 1)
      const result = decodeMessage(line)
      if (result.ok) onMessage(result.message)
    }
  })

  socket.on('connect', () => {
    if (scenario === 'close-during-startup') {
      socket.destroy()
      options.onExit?.('hangup')
      return
    }
    const token = scenario === 'bad-token' ? `${options.token}-wrong` : options.token
    const protocol = scenario === 'incompatible-protocol' ? [98, 99] : [PROTOCOL_VERSION]
    send('hello', helloBody(token, protocol, options.capabilities))
    for (const line of options.linesAfterHello ?? []) sendRaw(line)
  })

  return {
    received,
    started,
    closed,
    send,
    sendRaw,
    destroy() {
      stopTimers()
      socket.destroy()
    },
  }
}
