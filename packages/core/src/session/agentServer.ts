// The engine side of the connection: a TCP server on 127.0.0.1 (random port) that accepts one agent,
// checks the hello of each connection (token, protocol version) until one is valid, then stops listening. docs/AGENT_PROTOCOL.md, 1.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { createServer, type Socket } from 'node:net'
import { SUPPORTED_PROTOCOL_VERSIONS, type ProtocolMessage } from '@mas/contracts'
import type { Logger } from '../platform/logger.ts'
import { createAgentLink, type AgentLink } from './agentLink.ts'
import { SessionError, type HelloBody } from './types.ts'

export interface AuthenticatedAgent {
  readonly link: AgentLink
  readonly hello: HelloBody
  /** The protocol version both sides speak. */
  readonly protocol: number
}

export interface AgentServerOptions {
  readonly logger?: Logger
  /** Versions this engine speaks. Default: SUPPORTED_PROTOCOL_VERSIONS. */
  readonly supportedVersions?: readonly number[]
  /** Fixed token (tests). Default: 32 random bytes, base64url. */
  readonly token?: string
  readonly maxLineBytes?: number
  /** Time a new connection has to send its first line before it is dropped. Default: 10 000 ms. */
  readonly firstLineMs?: number
}

/** Connections waiting for their hello at the same time; the next ones are closed at once. */
const MAX_PENDING_CONNECTIONS = 8
const FIRST_LINE_MS = 10_000

export interface AgentServer {
  readonly port: number
  /** The token the agent must present. Never log it. */
  readonly token: string
  /**
   * Resolves with the first connection whose hello is valid (right token, a shared protocol).
   * A connection that is not the agent (a wrong token, a first line that is not a hello, silence
   * for firstLineMs, a hang-up) is dropped and the server keeps listening (SEC-04); the session's
   * helloMs bounds the wait. Rejects with a SessionError only for the agent of this session (right
   * token) when it speaks no common protocol version (protocol_mismatch).
   */
  waitForAgent(): Promise<AuthenticatedAgent>
  /**
   * Why the last connection that was not the agent was dropped, or null: the session names it when
   * no hello comes (I-8). Never contains the token.
   */
  lastDrop(): string | null
  /** Stops listening and drops a connection whose hello was not accepted yet. */
  close(): Promise<void>
}

/** The highest version present in both lists, or null. */
export function negotiateProtocol(agent: readonly number[], engine: readonly number[]): number | null {
  const common = agent.filter((version) => engine.includes(version))
  return common.length === 0 ? null : Math.max(...common)
}

function digest(text: string): Buffer {
  return createHash('sha256').update(text).digest()
}

/** Constant-time comparison; hashing first makes the length irrelevant. */
export function tokensEqual(expected: string, given: string): boolean {
  return timingSafeEqual(digest(expected), digest(given))
}

export async function startAgentServer(options: AgentServerOptions = {}): Promise<AgentServer> {
  const token = options.token ?? randomBytes(32).toString('base64url')
  const supported = options.supportedVersions ?? SUPPORTED_PROTOCOL_VERSIONS
  const logger = options.logger
  const firstLineMs = options.firstLineMs ?? FIRST_LINE_MS

  const pending = new Set<AgentLink>()
  const timers = new Map<AgentLink, NodeJS.Timeout>()
  let settled = false
  let lastDrop: string | null = null
  let resolveAgent: (agent: AuthenticatedAgent) => void = () => undefined
  let rejectAgent: (error: SessionError) => void = () => undefined
  const agentPromise = new Promise<AuthenticatedAgent>((resolve, reject) => {
    resolveAgent = resolve
    rejectAgent = reject
  })
  agentPromise.catch(() => undefined) // the session awaits it; this only prevents an unhandled rejection

  const server = createServer()

  const stopListening = () => {
    if (server.listening) server.close()
  }

  const forget = (link: AgentLink) => {
    pending.delete(link)
    const timer = timers.get(link)
    if (timer !== undefined) clearTimeout(timer)
    timers.delete(link)
  }

  /** Drops every connection that has not been accepted (the winner is forgotten first). */
  const dropAll = () => {
    for (const link of [...pending]) {
      forget(link)
      link.destroy()
    }
  }

  /**
   * A connection that is not the agent of this session (SEC-04): it is closed and the server keeps
   * listening for the real agent, until helloMs of the session. The token is never sent back.
   */
  const dropIntruder = (link: AgentLink, reason: string, agentMessage?: { code: string; message: string }) => {
    if (!pending.has(link)) return
    forget(link)
    lastDrop = reason
    logger?.warn('connection to the agent port dropped, still waiting for the agent', { reason })
    if (agentMessage !== undefined) {
      try {
        link.send('error', { ...agentMessage, fatal: true })
      } catch {
        // Not deliverable: the connection is closed below anyway.
      }
    }
    link.close()
  }

  /** The agent of this session (its token is right) but unusable: the session fails at once. */
  const rejectAgentLink = (link: AgentLink, error: SessionError, agentMessage: { code: string; message: string }) => {
    if (settled) return
    settled = true
    forget(link)
    logger?.warn('agent connection refused', { code: error.code, reason: error.message })
    try {
      link.send('error', { ...agentMessage, fatal: true })
    } catch {
      // Not deliverable: the connection is closed below anyway.
    }
    link.close()
    dropAll()
    stopListening()
    rejectAgent(error)
  }

  const onFirstMessage = (link: AgentLink, message: ProtocolMessage) => {
    if (settled || !pending.has(link)) return
    if (message.type !== 'hello') {
      dropIntruder(link, `the first message was "${message.type}", not "hello"`, {
        code: 'protocol_violation',
        message: 'The first message must be "hello".',
      })
      return
    }
    const hello = message.body
    if (!tokensEqual(token, hello.token)) {
      dropIntruder(link, 'a wrong token: not the game this session launched', {
        code: 'invalid_token',
        message: 'The session token is wrong.',
      })
      return
    }
    const protocol = negotiateProtocol(hello.protocol, supported)
    if (protocol === null) {
      const newer = Math.max(...hello.protocol) > Math.max(...supported)
      const advice = newer
        ? 'Update Cubefolio to a version that speaks the protocol of this agent.'
        : 'Update the capture agent (rebuild agents/) so that it speaks a protocol version this engine supports.'
      const text = `The agent speaks protocol version(s) ${hello.protocol.join(', ')}; this engine speaks ${supported.join(', ')}. ${advice}`
      rejectAgentLink(link, new SessionError('protocol_mismatch', text), { code: 'protocol_mismatch', message: text })
      return
    }
    settled = true
    forget(link)
    dropAll()
    link.setHandlers(null) // later messages wait for the session to take over
    stopListening()
    resolveAgent({ link, hello, protocol })
  }

  const onConnection = (socket: Socket) => {
    if (settled || pending.size >= MAX_PENDING_CONNECTIONS) {
      if (!settled) lastDrop = `more than ${MAX_PENDING_CONNECTIONS} connections waited for their hello`
      logger?.warn('connection to the agent port closed: the agent is known or too many wait')
      socket.destroy()
      return
    }
    const link = createAgentLink(
      socket,
      options.maxLineBytes === undefined ? {} : { maxLineBytes: options.maxLineBytes },
    )
    pending.add(link)
    // A client that says nothing must not keep its place: it has firstLineMs to send its hello.
    const timer = setTimeout(() => {
      dropIntruder(link, `no first line within ${firstLineMs} ms`)
      link.destroy()
    }, firstLineMs)
    timer.unref()
    timers.set(link, timer)
    link.setHandlers({
      onMessage: (message) => onFirstMessage(link, message),
      onRefused: (refusal) =>
        dropIntruder(link, `the first line was refused (${refusal.code}): ${refusal.detail}`, {
          code: 'protocol_violation',
          message: `The first line must be a valid hello (${refusal.code}).`,
        }),
      onClose: () => {
        if (pending.has(link)) {
          forget(link)
          lastDrop = 'the connection closed before its hello'
          logger?.warn('a connection to the agent port closed before its hello, still waiting for the agent')
        }
      },
    })
  }
  server.on('connection', onConnection)

  await new Promise<void>((resolve, rejectListen) => {
    server.once('error', rejectListen)
    server.listen({ host: '127.0.0.1', port: 0 }, () => {
      server.off('error', rejectListen)
      resolve()
    })
  })
  server.on('error', (error) => logger?.error('agent server error', { error }))

  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('the agent server has no TCP address')

  return {
    port: address.port,
    token,
    waitForAgent: () => agentPromise,
    lastDrop: () => lastDrop,
    close: () =>
      new Promise<void>((resolve) => {
        dropAll()
        if (!server.listening) {
          resolve()
          return
        }
        server.close(() => resolve())
      }),
  }
}
