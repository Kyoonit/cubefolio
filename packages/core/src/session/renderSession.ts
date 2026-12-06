// One game session: launch the game with the agent properties, handshake, wait for the studio
// world, watch the agent's heartbeat and the game process, stop cleanly or kill the process tree.
// Once ready (wave 03): enumeration and render jobs, at most MAX_OUTSTANDING_JOBS without an answer.
// The state machine and delays are described in session/README.md.
import { randomBytes } from 'node:crypto'
import { appendFileSync, mkdirSync } from 'node:fs'
import { basename, join } from 'node:path'
import {
  MAX_OUTSTANDING_JOBS,
  MESSAGE_SENDERS,
  type InventoryEntry,
  type MessageOf,
  type ProtocolMessage,
} from '@mas/contracts'
import type { GameExit, GameProcess } from '../minecraft/types.ts'
import { createLogger, type LogLevel, type Logger } from '../platform/logger.ts'
import { startAgentServer, type AgentServer } from './agentServer.ts'
import type { AgentLink } from './agentLink.ts'
import { DEFAULT_SESSION_TIMEOUTS, EXIT_GRACE_MS } from './timeouts.ts'
import {
  SessionError,
  type EnumerateBody,
  type HeartbeatBody,
  type ReadyBody,
  type RenderBody,
  type RenderOutcome,
  type RenderSession,
  type SessionEvents,
  type SessionLauncher,
  type SessionReady,
  type SessionState,
  type SessionStop,
  type SessionTimeouts,
} from './types.ts'

export interface RenderSessionOptions {
  readonly launcher: SessionLauncher
  /** Folder of the session; created if missing. session.log is written here. */
  readonly sessionDir: string
  readonly timeouts?: Partial<SessionTimeouts>
  readonly events?: SessionEvents
  /** Engine logger; the session also writes its own journal to <sessionDir>/session.log. */
  readonly logger?: Logger
  readonly id?: string
  /** Settings sent in welcome. Defaults: en_us, 6000 ticks (noon). */
  readonly settings?: { readonly language?: string; readonly frozenTime?: number }
  /** Wait for the game's exit after the agent connection dropped. Default: EXIT_GRACE_MS. */
  readonly exitGraceMs?: number
}

const DEFAULT_LANGUAGE = 'en_us'
const DEFAULT_FROZEN_TIME = 6000
const REDACTED = '[redacted]'
const NOT_STARTED: GameExit = { code: null, signal: null, forced: false, crash: null, durationMs: 0 }

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** A timer that does not keep the process alive and can be cancelled. */
function timer(ms: number): { readonly promise: Promise<void>; cancel(): void } {
  let handle: NodeJS.Timeout | undefined
  const promise = new Promise<void>((resolve) => {
    handle = setTimeout(resolve, ms)
    handle.unref()
  })
  return { promise, cancel: () => clearTimeout(handle) }
}

function deferred<T>(): { promise: Promise<T>; resolve(value: T): void } {
  let resolve: (value: T) => void = () => undefined
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

/** A job sent to the agent and not yet answered. */
interface WaitingJob {
  readonly job: string
  /** Identifier of the render message, which an `error` of the agent names in `re`. */
  readonly messageId: string
  resolve(outcome: RenderOutcome): void
  reject(error: SessionError): void
}

/** The enumeration in progress: chunks received so far. */
interface RunningEnumeration {
  readonly messageId: string
  readonly entries: InventoryEntry[]
  nextChunk: number
  readonly timer: NodeJS.Timeout
  resolve(entries: readonly InventoryEntry[]): void
  reject(error: SessionError): void
}

export function createRenderSession(options: RenderSessionOptions): RenderSession {
  const id = options.id ?? `s-${randomBytes(4).toString('hex')}`
  const timeouts: SessionTimeouts = { ...DEFAULT_SESSION_TIMEOUTS, ...options.timeouts }
  const graceMs = options.exitGraceMs ?? EXIT_GRACE_MS
  const settings = {
    language: options.settings?.language ?? DEFAULT_LANGUAGE,
    frozenTime: options.settings?.frozenTime ?? DEFAULT_FROZEN_TIME,
  }
  const events = options.events
  const logPath = join(options.sessionDir, 'session.log')

  let state: SessionState = 'created'
  let failure: SessionError | null = null
  let stopRequested = false
  let stopPromise: Promise<SessionStop> | null = null
  let killPromise: Promise<void> | null = null
  let serverClosing: Promise<void> | null = null
  /** Settles once start() has returned or failed and cleaned up; a stop while starting waits for it. */
  let startSettled: Promise<void> = Promise.resolve()
  let token = ''
  let server: AgentServer | null = null
  let game: GameProcess | null = null
  let link: AgentLink | null = null
  let gameExit: GameExit | null = null
  let byeReason: string | null = null
  let logDirReady = false
  let lastHeartbeat: HeartbeatBody | null = null
  /** Jobs waiting for an answer, in sending order (the agent's FIFO): the first is the oldest. */
  const waiting = new Map<string, WaitingJob>()
  let enumeration: RunningEnumeration | null = null
  /** Fires when jobs wait and no answer arrives for renderJobMs. */
  let jobWatch: NodeJS.Timeout | undefined
  const bye = deferred<void>()
  const studioReady = deferred<ReadyBody>()
  let rejectAbort: (error: SessionError) => void = () => undefined
  const abortPromise = new Promise<never>((_, reject) => {
    rejectAbort = reject
  })
  abortPromise.catch(() => undefined) // consumed by until(); this only prevents an unhandled rejection

  // ----- journal: JSON lines in <sessionDir>/session.log, token redacted ---------------------

  const redact = (text: string) => (token === '' ? text : text.split(token).join(REDACTED))
  const engineLogger = options.logger?.child('session', { session: id })
  let journalFailed = false
  const journal = createLogger({
    scope: 'session',
    level: 'debug',
    fields: { session: id },
    sink: (record) => {
      try {
        if (!logDirReady) {
          mkdirSync(options.sessionDir, { recursive: true })
          logDirReady = true
        }
        appendFileSync(logPath, `${redact(JSON.stringify(record))}\n`)
      } catch (error) {
        // A journal that cannot be written must not take the session down: the engine log says so, once.
        if (!journalFailed) {
          journalFailed = true
          engineLogger?.warn('session.log cannot be written', { error })
        }
      }
    },
  })
  const note = (level: LogLevel, message: string, fields?: Record<string, unknown>) => {
    journal[level](message, fields)
    engineLogger?.[level](message, fields)
  }
  // The agent server writes to session.log too: why a connection to the agent port was dropped
  // stays next to the session, with or without an engine log (D-118).
  const serverJournal = journal.child('server')
  const serverEngine = options.logger?.child('session.server')
  const serverLogger = createLogger({
    scope: 'session.server',
    level: 'debug',
    sink: ({ time: _time, scope: _scope, level, message, ...fields }) => {
      serverJournal[level](message, fields)
      serverEngine?.[level](message, fields)
    },
  })
  const safe = (call: () => void) => {
    try {
      call()
    } catch (error) {
      note('warn', 'a session listener threw', { error })
    }
  }

  const setState = (next: SessionState) => {
    if (state === next) return
    state = next
    note('info', `state: ${next}`)
    safe(() => events?.onState?.(next))
  }

  // ----- failure and teardown ----------------------------------------------------------------

  /** Kills the game process tree if it runs. Kills once, whoever asks. */
  const killGame = (): Promise<void> => {
    if (killPromise === null && game !== null && game.isRunning()) {
      killPromise = game.kill().then((exit) => {
        gameExit = exit
        note('info', 'game process tree killed')
      })
    }
    return killPromise ?? Promise.resolve()
  }

  /**
   * Closes the link and the server and kills the game if it still runs. Can run again: a stop while
   * the session starts runs it before the launcher has returned, then once start() has settled, so
   * a server or a game that appeared in between is not left behind.
   */
  const teardown = async (): Promise<void> => {
    try {
      link?.unwatchSilence()
      link?.destroy()
      if (serverClosing === null && server !== null) serverClosing = server.close()
      await serverClosing
      await killGame()
    } catch (error) {
      note('error', 'teardown failed', { error })
    }
  }

  const clearJobWatch = () => {
    if (jobWatch !== undefined) clearTimeout(jobWatch)
    jobWatch = undefined
  }

  /** Rejects every job still waiting and the enumeration in progress (failure or stop). */
  const rejectWaiting = (error: SessionError) => {
    clearJobWatch()
    const jobs = [...waiting.values()]
    waiting.clear()
    for (const job of jobs) job.reject(error)
    const running = enumeration
    enumeration = null
    if (running !== null) {
      clearTimeout(running.timer)
      running.reject(error)
    }
  }

  /** Records the first failure, tells the listeners and cleans up. Later failures are ignored. */
  const failWith = (error: SessionError): SessionError => {
    if (failure !== null) return failure
    failure = error
    note('error', 'session failed', {
      code: error.code,
      reason: error.message,
      crash: error.crash,
      waitingJobs: waiting.size,
    })
    setState(stopRequested ? 'stopped' : 'failed')
    rejectWaiting(error)
    if (!stopRequested) safe(() => events?.onFailed?.(error))
    rejectAbort(error)
    void teardown()
    return error
  }

  // ----- jobs and enumeration ------------------------------------------------------------------

  /**
   * The agent renders its jobs one at a time, in order: while jobs wait, an answer is due within
   * renderJobMs of the previous one (or of the first send). Re-armed on every send to an empty
   * queue and on every answer.
   */
  const armJobWatch = () => {
    clearJobWatch()
    if (waiting.size === 0 || failure !== null) return
    const limit = timeouts.renderJobMs
    jobWatch = setTimeout(() => {
      jobWatch = undefined
      const oldest = waiting.keys().next().value ?? 'unknown'
      failWith(
        new SessionError(
          'render_timeout',
          `no answer from the capture agent within ${limit} ms while job ${oldest} was the oldest waiting; the game is considered stuck`,
        ),
      )
    }, limit)
  }

  const settleJob = (outcome: RenderOutcome) => {
    const job = waiting.get(outcome.body.job)
    if (job === undefined) {
      note('warn', 'ignored an answer for a job that was not waiting', { job: outcome.body.job, kind: outcome.kind })
      return
    }
    waiting.delete(job.job)
    armJobWatch()
    job.resolve(outcome)
  }

  const finishEnumeration = (result: { entries: readonly InventoryEntry[] } | { error: SessionError }) => {
    const running = enumeration
    if (running === null) return
    enumeration = null
    clearTimeout(running.timer)
    if ('error' in result) running.reject(result.error)
    else running.resolve(result.entries)
  }

  const onInventory = (message: MessageOf<'inventory'>) => {
    const running = enumeration
    if (running === null || message.re !== running.messageId) {
      note('warn', 'ignored an inventory chunk that answers no enumeration in progress', {
        re: message.re,
        chunk: message.body.chunk,
      })
      return
    }
    const { chunk, entries, lastChunk } = message.body
    if (chunk !== running.nextChunk) {
      finishEnumeration({
        error: new SessionError(
          'enumeration_failed',
          `the capture agent sent inventory chunk ${chunk} where chunk ${running.nextChunk} was expected`,
        ),
      })
      return
    }
    running.nextChunk += 1
    for (const entry of entries) running.entries.push(entry)
    if (lastChunk) {
      note('info', 'enumeration received', { chunks: running.nextChunk, entries: running.entries.length })
      finishEnumeration({ entries: running.entries })
    }
  }

  /** A non-fatal error of the agent that answers one of our messages ends what that message asked. */
  const onAnsweringError = (message: MessageOf<'error'>): void => {
    const re = message.re
    if (re === null) return
    const body = message.body
    if (enumeration?.messageId === re) {
      finishEnumeration({
        error: new SessionError(
          'enumeration_failed',
          `the capture agent could not list the elements (${body.code}): ${redact(body.message)}`,
        ),
      })
      return
    }
    for (const job of waiting.values()) {
      if (job.messageId !== re) continue
      waiting.delete(job.job)
      armJobWatch()
      job.reject(
        new SessionError(
          'protocol_violation',
          `the capture agent refused the render line of job ${job.job} (${body.code}): ${redact(body.message)}`,
        ),
      )
      return
    }
  }

  const classifyExit = (exit: GameExit): SessionError =>
    exit.crash !== null
      ? new SessionError('game_crashed', `the Minecraft client crashed: ${exit.crash.summary}`, { crash: exit.crash })
      : new SessionError(
          'client_closed',
          `the Minecraft client was closed${state === 'ready' ? '' : ' before the studio world was ready'}`,
        )

  const onGameExit = (exit: GameExit) => {
    gameExit = exit
    note('info', 'game exited', { code: exit.code, signal: exit.signal, forced: exit.forced, crash: exit.crash })
    if (stopRequested || failure !== null) return
    failWith(classifyExit(exit))
  }

  /** The agent connection dropped: the exit of the game, if it follows, tells why. */
  const onConnectionLost = async (detail: string) => {
    if (stopRequested || failure !== null || game === null) return
    const wait = timer(graceMs)
    await Promise.race([game.exited, wait.promise])
    wait.cancel()
    if (stopRequested || failure !== null) return
    failWith(new SessionError('client_closed', `the connection to the capture agent was lost (${detail})`))
  }

  // ----- messages of the agent ---------------------------------------------------------------

  const onAgentMessage = (message: ProtocolMessage) => {
    if (message.type === 'bye') {
      byeReason = message.body.reason
      bye.resolve()
      note('info', 'the agent said bye', { reason: byeReason })
      return
    }
    if (stopRequested || failure !== null) return
    if (MESSAGE_SENDERS[message.type] === 'engine') {
      failWith(
        new SessionError('protocol_violation', `the agent sent "${message.type}", a message only the engine sends`),
      )
      return
    }
    switch (message.type) {
      case 'heartbeat':
        lastHeartbeat = message.body
        safe(() => events?.onHeartbeat?.(message.body))
        break
      case 'inventory':
        onInventory(message)
        break
      case 'rendered':
        settleJob({ kind: 'rendered', body: message.body })
        break
      case 'failed':
        settleJob({ kind: 'failed', body: message.body })
        break
      case 'log': {
        const text = redact(message.body.message)
        journal.child('agent')[message.body.level](text)
        safe(() => events?.onLog?.({ level: message.body.level, message: text }))
        break
      }
      case 'error':
        if (message.body.fatal) {
          failWith(
            new SessionError(
              'agent_error',
              `the capture agent reported a fatal error (${message.body.code}): ${redact(message.body.message)}`,
            ),
          )
        } else {
          note('warn', 'the agent reported an error', {
            code: message.body.code,
            message: redact(message.body.message),
            re: message.re,
          })
          onAnsweringError(message)
        }
        break
      case 'ready':
        if (state === 'studio') studioReady.resolve(message.body)
        else note('warn', 'ignored an unexpected ready message', { state })
        break
      default:
        failWith(new SessionError('protocol_violation', `unexpected "${message.type}" message from the agent`))
    }
  }

  // ----- start ---------------------------------------------------------------------------------

  /** Waits for `promise`, a failure of the session, or `ms`, whichever comes first. */
  const until = <T>(promise: Promise<T>, ms: number, onTimeout: () => SessionError): Promise<T> => {
    let handle: NodeJS.Timeout | undefined
    const late = new Promise<never>((_, reject) => {
      handle = setTimeout(() => reject(onTimeout()), ms)
    })
    return Promise.race([promise, abortPromise, late]).finally(() => clearTimeout(handle))
  }

  /** Throws the failure recorded meanwhile (a stop, a crash) so that start() cleans up. */
  const throwIfFailed = (): void => {
    if (failure !== null) throw failure
  }

  async function startUp(): Promise<SessionReady> {
    const startedAt = performance.now()
    setState('launching')
    // The folder name only: session.log lies in it, and its absolute path names the Windows user (TEC-12).
    note('info', 'starting session', { folder: basename(options.sessionDir) })

    const listening = await startAgentServer({ logger: serverLogger })
    server = listening
    token = listening.token
    // Stopped meanwhile: start() cleans up, the server included, before stop() returns.
    throwIfFailed()
    let proc: GameProcess
    try {
      proc = await options.launcher.start({ port: listening.port, token, session: id, outDir: options.sessionDir })
    } catch (error) {
      if (error instanceof SessionError) throw error
      throw new SessionError('launch_failed', `could not start Minecraft: ${errorMessage(error)}`, { cause: error })
    }
    game = proc
    void proc.exited.then(onGameExit)
    // Stopped or failed while the launcher was still starting the game: the teardown that ran then
    // could not see this process; start() kills it (no orphan, no instance lock left).
    throwIfFailed()
    const launchedAt = performance.now()
    note('info', 'game process started', { pid: proc.pid, port: listening.port })

    setState('handshake')
    // A connection dropped before its hello does not fail the session (SEC-04): the exit of the game
    // ends the wait, or helloMs does, and then the error names why the last one was dropped (I-8).
    const agent = await until(listening.waitForAgent(), timeouts.helloMs, () => {
      const dropped = listening.lastDrop()
      const why = dropped === null ? '' : `; the last connection to the agent port was dropped: ${dropped}`
      return new SessionError('hello_timeout', `no hello from the capture agent within ${timeouts.helloMs} ms${why}`)
    })
    const helloAt = performance.now()
    const connection = agent.link
    link = connection
    const helloFields: Record<string, unknown> = { ...agent.hello }
    delete helloFields['token']
    note('info', 'hello received', { protocol: agent.protocol, hello: helloFields })

    connection.setHandlers({
      onMessage: onAgentMessage,
      onRefused: (refusal) =>
        note('warn', 'a line of the agent was refused', { code: refusal.code, detail: refusal.detail }),
      onClose: (error) => {
        if (stopRequested || failure !== null) return
        void onConnectionLost(error === null ? 'closed' : error.message)
      },
    })
    connection.watchSilence(timeouts.heartbeatSilenceMs, () => {
      failWith(
        new SessionError(
          'agent_frozen',
          `the capture agent sent nothing for ${timeouts.heartbeatSilenceMs} ms; it is considered frozen`,
        ),
      )
    })
    setState('studio')
    connection.send('welcome', { protocol: agent.protocol, session: id, settings })

    const ready = await until(
      studioReady.promise,
      timeouts.readyMs,
      () => new SessionError('ready_timeout', `the studio world was not ready within ${timeouts.readyMs} ms`),
    )
    // Games before 1.11 spell their codes en_US, later ones en_us: the same language either way.
    const wanted = settings.language.toLowerCase()
    if (!ready.languages.some((code) => code.toLowerCase() === wanted)) {
      note('warn', 'the requested language is not offered by the game', {
        language: settings.language,
        languages: ready.languages,
      })
    }
    const readyAt = performance.now()
    setState('ready')
    const result: SessionReady = {
      sessionId: id,
      protocol: agent.protocol,
      hello: { ...agent.hello, token: REDACTED },
      ready,
      ...(options.launcher.coverage === undefined ? {} : { coverage: [...options.launcher.coverage] }),
      durations: {
        launchToHelloMs: Math.round(helloAt - launchedAt),
        helloToReadyMs: Math.round(readyAt - helloAt),
        totalMs: Math.round(readyAt - startedAt),
      },
    }
    note('info', 'session ready', { durations: result.durations, registries: ready.registries })
    return result
  }

  async function start(): Promise<SessionReady> {
    if (state !== 'created') throw new Error(`session ${id} was already started`)
    // Set before startUp() runs: a listener of the first state may already call stop().
    const settled = deferred<void>()
    startSettled = settled.promise
    try {
      return await startUp()
    } catch (error) {
      const failed =
        failure ??
        failWith(
          error instanceof SessionError
            ? error
            : new SessionError('launch_failed', errorMessage(error), { cause: error }),
        )
      await teardown()
      throw failed
    } finally {
      settled.resolve()
    }
  }

  // ----- stop ----------------------------------------------------------------------------------

  async function stopNow(reason: string): Promise<SessionStop> {
    const startedAt = performance.now()
    const elapsed = () => Math.round(performance.now() - startedAt)
    if (state === 'created') {
      stopRequested = true
      setState('stopped')
      return { clean: false, byeReason: null, exit: NOT_STARTED, durationMs: 0 }
    }
    const wasReady = state === 'ready'
    stopRequested = true
    note('info', 'stop requested', { reason, state })
    if (!wasReady) {
      // Failed, or still starting: nothing to ask politely, the teardown kills what is left.
      if (failure === null) failWith(new SessionError('launch_failed', 'the session was stopped before it was ready'))
      await teardown()
      // A launcher still running may hand over a game after this teardown: start() then kills it
      // and cleans up again. Waiting for it means no game is left when stop() resolves.
      await startSettled
      await teardown()
      const exit = gameExit ?? (game === null ? NOT_STARTED : await game.exited)
      return { clean: false, byeReason, exit, durationMs: elapsed() }
    }

    setState('stopping')
    if (waiting.size > 0 || enumeration !== null) {
      note('info', 'stopping with work still waiting for an answer', {
        waitingJobs: waiting.size,
        enumerating: enumeration !== null,
      })
    }
    rejectWaiting(new SessionError('session_stopped', `the session was stopped (${reason}) before the answer arrived`))
    link?.unwatchSilence()
    try {
      link?.send('shutdown', { reason })
    } catch (error) {
      note('warn', 'could not send shutdown', { error })
    }
    const running = game as GameProcess
    const limit = timer(timeouts.stopMs)
    const exited = await Promise.race([running.exited, limit.promise.then(() => null)])
    limit.cancel()
    let exit: GameExit
    if (exited !== null) {
      exit = exited
      if (byeReason === null) {
        // The exit can be reported before the last bytes of the connection are read.
        const wait = timer(Math.min(graceMs, timeouts.stopMs))
        await Promise.race([bye.promise, link?.whenClosed ?? Promise.resolve(), wait.promise])
        wait.cancel()
      }
    } else {
      note('warn', 'the game did not exit after shutdown; killing the process tree', { stopMs: timeouts.stopMs })
      exit = await running.kill()
    }
    await teardown()
    setState('stopped')
    const clean = exited !== null && byeReason !== null && !exit.forced && exit.crash === null
    note('info', 'session stopped', { clean, byeReason })
    return { clean, byeReason, exit, durationMs: elapsed() }
  }

  // ----- enumeration and jobs (wave 03) --------------------------------------------------------

  /** Throws for a call that cannot be valid now; null when the session is ready to send. */
  const refusal = (what: string): SessionError | null => {
    if (failure !== null) return failure
    if (stopRequested) return new SessionError('session_stopped', `the session was stopped; ${what} was not sent`)
    if (state !== 'ready' || link === null) throw new Error(`session ${id} is not ready (${state}): cannot ${what}`)
    return null
  }

  function enumerate(request: EnumerateBody): Promise<readonly InventoryEntry[]> {
    const refused = refusal('enumerate')
    if (refused !== null) return Promise.reject(refused)
    if (enumeration !== null) throw new Error(`session ${id} is already enumerating`)
    const connection = link as AgentLink
    const messageId = connection.send('enumerate', request)
    const limit = timeouts.enumerateMs
    return new Promise<readonly InventoryEntry[]>((resolve, reject) => {
      const timer = setTimeout(() => {
        failWith(
          new SessionError('enumeration_failed', `the capture agent did not finish the enumeration within ${limit} ms`),
        )
      }, limit)
      enumeration = { messageId, entries: [], nextChunk: 0, timer, resolve, reject }
      note('info', 'enumeration requested', { kinds: request.kinds, includeVariants: request.includeVariants })
    })
  }

  function render(job: RenderBody): Promise<RenderOutcome> {
    const refused = refusal(`render job ${job.job}`)
    if (refused !== null) return Promise.reject(refused)
    if (waiting.size >= MAX_OUTSTANDING_JOBS) {
      throw new RangeError(
        `${waiting.size} jobs already wait for an answer; at most ${MAX_OUTSTANDING_JOBS} may (back-pressure, docs/AGENT_PROTOCOL.md, section 6)`,
      )
    }
    if (waiting.has(job.job)) throw new Error(`job ${job.job} already waits for an answer`)
    const connection = link as AgentLink
    const messageId = connection.send('render', job)
    return new Promise<RenderOutcome>((resolve, reject) => {
      waiting.set(job.job, { job: job.job, messageId, resolve, reject })
      if (waiting.size === 1) armJobWatch()
    })
  }

  function cancel(jobs: readonly string[] | 'all'): void {
    if (state !== 'ready' || link === null || failure !== null) return
    if (jobs !== 'all' && jobs.length === 0) return
    try {
      link.send('cancel', jobs === 'all' ? { all: true, jobs: [] } : { all: false, jobs: [...jobs] })
      note('info', 'cancel sent', { jobs: jobs === 'all' ? 'all' : jobs.length })
    } catch (error) {
      note('warn', 'could not send cancel', { error })
    }
  }

  function stop(reason = 'stop requested'): Promise<SessionStop> {
    stopPromise ??= stopNow(reason).catch(async (error: unknown) => {
      note('error', 'stop failed', { error })
      await teardown()
      return { clean: false, byeReason, exit: gameExit ?? NOT_STARTED, durationMs: 0 }
    })
    return stopPromise
  }

  return {
    id,
    get state() {
      return state
    },
    get failure() {
      return failure
    },
    get outstanding() {
      return waiting.size
    },
    get lastHeartbeat() {
      return lastHeartbeat
    },
    start,
    stop,
    enumerate,
    render,
    cancel,
  }
}
