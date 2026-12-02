// One connection to the capture agent: UTF-8 lines split with a bounded memory use, decoded with
// the shared codec, answered with a non-fatal error when a line is refused, and watched for silence.
import type { Socket } from 'node:net'
import {
  MAX_LINE_BYTES,
  PROTOCOL_VERSION,
  decodeMessage,
  encodeMessage,
  type DecodeResult,
  type MessageOf,
  type MessageType,
  type ProtocolMessage,
} from '@mas/contracts'

export type LineRefusal = Extract<DecodeResult, { ok: false }>

export interface AgentLinkHandlers {
  onMessage?(message: ProtocolMessage): void
  /** A line was refused; the link already answered it with a non-fatal error. */
  onRefused?(refusal: LineRefusal): void
  /** The connection ended (error is set when it ended on a socket error). */
  onClose?(error: Error | null): void
}

export interface AgentLinkOptions {
  /** Longest accepted line in bytes. Default: MAX_LINE_BYTES. */
  readonly maxLineBytes?: number
}

export interface AgentLink {
  readonly closed: boolean
  /** Resolves when the connection has ended. */
  readonly whenClosed: Promise<void>
  /**
   * Sets who receives the events. Events that arrive while nobody listens (null) are kept, in order,
   * and delivered when handlers are set again.
   */
  setHandlers(handlers: AgentLinkHandlers | null): void
  /** Sends a message (identifier `e-<n>`); returns its identifier. Throws if the message is invalid. */
  send<T extends MessageType>(type: T, body: MessageOf<T>['body'], re?: string | null): string
  /** Calls `onSilence` once if nothing is received for `ms`; every received line re-arms it. */
  watchSilence(ms: number, onSilence: () => void): void
  unwatchSilence(): void
  /** Ends the connection after the pending writes. */
  close(): void
  /** Ends the connection now. */
  destroy(): void
}

type LinkEvent =
  | { readonly kind: 'message'; readonly message: ProtocolMessage }
  | { readonly kind: 'refused'; readonly refusal: LineRefusal }
  | { readonly kind: 'close'; readonly error: Error | null }

const LINE_FEED = 0x0a
const CLOSE_FALLBACK_MS = 1_000

export function createAgentLink(socket: Socket, options: AgentLinkOptions = {}): AgentLink {
  const maxLineBytes = options.maxLineBytes ?? MAX_LINE_BYTES
  const queue: LinkEvent[] = []
  let handlers: AgentLinkHandlers | null = null
  let closed = false
  let socketError: Error | null = null
  let nextId = 0
  let silenceTimer: NodeJS.Timeout | undefined
  let silence: { readonly ms: number; readonly onSilence: () => void } | null = null
  let resolveClosed: () => void = () => undefined
  const whenClosed = new Promise<void>((resolve) => {
    resolveClosed = resolve
  })

  socket.setNoDelay(true)

  const dispatch = (event: LinkEvent) => {
    if (event.kind === 'message') handlers?.onMessage?.(event.message)
    else if (event.kind === 'refused') handlers?.onRefused?.(event.refusal)
    else handlers?.onClose?.(event.error)
  }
  const flush = () => {
    while (handlers !== null && queue.length > 0) dispatch(queue.shift() as LinkEvent)
  }
  const emit = (event: LinkEvent) => {
    queue.push(event)
    flush()
  }

  const clearSilence = () => {
    if (silenceTimer !== undefined) clearTimeout(silenceTimer)
    silenceTimer = undefined
  }
  const armSilence = () => {
    clearSilence()
    if (silence === null || closed) return
    const { ms, onSilence } = silence
    silenceTimer = setTimeout(() => {
      silenceTimer = undefined
      silence = null
      onSilence()
    }, ms)
  }

  const send: AgentLink['send'] = (type, body, re = null) => {
    const id = `e-${++nextId}`
    const line = encodeMessage({ v: PROTOCOL_VERSION, type, id, re, body } as ProtocolMessage)
    if (!closed && socket.writable) socket.write(`${line}\n`)
    return id
  }

  const handleLine = (text: string) => {
    armSilence()
    const result = decodeMessage(text)
    if (result.ok) {
      emit({ kind: 'message', message: result.message })
      return
    }
    // Answer the refused line; the agent decides what to do with it. The line is not echoed back.
    try {
      send('error', { code: result.code, message: result.detail || result.code, fatal: false }, result.id)
    } catch {
      // The refusal itself could not be encoded: nothing more to say.
    }
    emit({ kind: 'refused', refusal: result })
  }

  // The current line is kept as chunks, never beyond maxLineBytes: a longer line is dropped as it
  // arrives and refused once its line feed is seen.
  let chunks: Buffer[] = []
  let lineBytes = 0
  let discarding = false

  socket.on('data', (data: Buffer) => {
    let start = 0
    while (start < data.length) {
      const feed = data.indexOf(LINE_FEED, start)
      const end = feed === -1 ? data.length : feed
      if (!discarding) {
        if (lineBytes + (end - start) > maxLineBytes) {
          discarding = true
          chunks = []
          lineBytes = 0
        } else {
          chunks.push(data.subarray(start, end))
          lineBytes += end - start
        }
      }
      if (feed === -1) break
      if (discarding) {
        discarding = false
        armSilence()
        const detail = `line longer than ${maxLineBytes} bytes`
        try {
          send('error', { code: 'malformed', message: detail, fatal: false })
        } catch {
          // Cannot happen with this body; kept so that a data handler never throws.
        }
        emit({ kind: 'refused', refusal: { ok: false, code: 'malformed', detail, id: null } })
      } else {
        const text = Buffer.concat(chunks).toString('utf8')
        chunks = []
        lineBytes = 0
        handleLine(text)
      }
      start = feed + 1
    }
  })

  socket.on('error', (error: Error) => {
    socketError = error
  })
  socket.on('close', () => {
    if (closed) return
    closed = true
    clearSilence()
    silence = null
    resolveClosed()
    emit({ kind: 'close', error: socketError })
  })

  return {
    get closed() {
      return closed
    },
    whenClosed,
    setHandlers(next) {
      handlers = next
      flush()
    },
    send,
    watchSilence(ms, onSilence) {
      silence = { ms, onSilence }
      armSilence()
    },
    unwatchSilence() {
      silence = null
      clearSilence()
    },
    close() {
      clearSilence()
      if (closed) return
      socket.end()
      setTimeout(() => socket.destroy(), CLOSE_FALLBACK_MS).unref()
    },
    destroy() {
      clearSilence()
      socket.destroy()
    },
  }
}
