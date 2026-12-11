// A local update feed for the update trials (D-103, wave U2): serves a folder over HTTP on 127.0.0.1
// only, the way a generic electron-updater feed is read, and can break on purpose so that the
// application's behaviour under a bad network can be tried for real.
//   node scripts/release/testFeed.mjs --dir <folder> [--port 45780]
//        [--fault stall|cut|corrupt|429|403|agents-signature|agents-older|agents-protocol|agents-redirect]
//        [--times 1] [--target <file name suffix>] [--after <bytes>] [--at <byte offset>]
//        [--retry-after <seconds>] [--http-date]
// Every request is logged: method, path, Range, status, bytes sent, and the fault applied.
// Ranges: one range gives 206 with Content-Range; several give 206 multipart/byteranges, one part per
// range in the order asked (what electron-updater's differential download sends against a generic
// feed); an unsatisfiable range gives 416; a malformed Range header is ignored (200, RFC 9110).
// Faults, each applied to the first --times matching requests only, so that the next attempt works:
//   stall    the response stops after --after bytes and the socket stays open, silent (watchdog)
//   cut      the socket is destroyed after --after bytes (a cut connection)
//   corrupt  one byte of the file, at --at (default: the middle), is inverted in what is sent
//   429      429 Too Many Requests with Retry-After (seconds, or an HTTP date with --http-date)
//   403      403 with x-ratelimit-remaining: 0 and x-ratelimit-reset (GitHub's rate limit)
// and those of an agents pack (D-247, scripts/release/agentsPack.mjs):
//   agents-signature  agents.json.sig is the same JSON with its decoded signature bytes altered (still
//                     64 bytes of base64): it no longer matches
//   agents-older      agents.json gets generatedAt 2000-01-01T00:00:00.000Z, and agents.json.sig (its own
//                     counter) is signed again for those bytes: the signature is good, only the age is wrong
//   agents-protocol   the same, every agent's protocol replaced by [99]
//   agents-redirect   302 to the same server under its other loopback name (http://localhost:<this port>
//                     <same path> when asked as 127.0.0.1, http://127.0.0.1:... when asked as localhost):
//                     another host, so that a client that refuses proves it checks the host
// A jar whose bytes differ from its SHA-256 is --fault corrupt --target .jar. agents-older and
// agents-protocol re-serialise the manifest (2-space indentation, final newline) and sign with the key of
// MAS_UPDATE_SIGNING_KEY_FILE or UPDATE_SIGNING_KEY (lib/keys.mjs, readSigningKey), product and
// appVersion taken from the agents.json.sig served; a key of releaseKeys.json is refused: the feed signs
// only with a test key.
// A matching request is one whose path ends with --target (default: .exe for stall, cut and corrupt,
// .yml for 429 and 403, agents.json.sig for agents-signature, agents.json for agents-older and
// agents-protocol, whose signature is <target>.sig, and .jar for agents-redirect); for stall and cut its
// body must be longer than --after, for corrupt its bytes must include --at. Stops on Ctrl+C. Never
// listens on another address than 127.0.0.1.
import { randomBytes } from 'node:crypto'
import { createReadStream, readFileSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { extname, isAbsolute, relative, resolve, sep } from 'node:path'
import { SIGNATURE_SUFFIX } from '../../packages/contracts/src/release.ts'
import { guarded, parseArgs, ReleaseError, runAsScript, UsageError } from './lib/common.mjs'
import { keyIdOf, publicKeyBase64, readReleaseKeys, readSigningKey } from './lib/keys.mjs'
import { buildAgentsSignature } from './lib/signature.mjs'

const USAGE =
  'node scripts/release/testFeed.mjs --dir <folder> [--port 45780] [--fault stall|cut|corrupt|429|403|agents-signature|agents-older|agents-protocol|agents-redirect] [--times 1] [--target <suffix>] [--after <bytes>] [--at <offset>] [--retry-after <seconds>] [--http-date]'

export const HOST = '127.0.0.1'
export const DEFAULT_PORT = 45780
export const FAULTS = [
  'stall',
  'cut',
  'corrupt',
  '429',
  '403',
  'agents-signature',
  'agents-older',
  'agents-protocol',
  'agents-redirect',
]
const DEFAULT_TARGET = {
  stall: '.exe',
  cut: '.exe',
  corrupt: '.exe',
  429: '.yml',
  403: '.yml',
  'agents-signature': 'agents.json.sig',
  'agents-older': 'agents.json',
  'agents-protocol': 'agents.json',
  'agents-redirect': '.jar',
}
/** The faults that serve an altered agents.json with a signature made again for it. */
export const SIGNED_AGAIN_FAULTS = ['agents-older', 'agents-protocol']
export const OLDER_GENERATED_AT = '2000-01-01T00:00:00.000Z'
export const FOREIGN_PROTOCOL = 99
const DEFAULT_AFTER = 1024 * 1024
const DEFAULT_RETRY_AFTER = 60

const CONTENT_TYPES = { '.yml': 'text/yaml; charset=utf-8', '.sig': 'application/json', '.json': 'application/json' }

/**
 * The byte ranges a Range header asks of a file of `size` bytes (RFC 9110, section 14):
 * `{ kind: 'full' }` without a header, with another unit or a malformed one (the header is then
 * ignored); `{ kind: 'unsatisfiable' }` when no range falls inside the file; otherwise
 * `{ kind: 'ranges', ranges: [{ start, end }] }`, inclusive, clamped to the file, in the order asked
 * and never merged (a multipart answer has one part per range, which electron-updater counts on).
 */
export function parseRange(header, size) {
  if (header === undefined || header.trim() === '') return { kind: 'full' }
  const match = /^bytes=(.+)$/i.exec(header.trim())
  if (match === null) return { kind: 'full' }
  const ranges = []
  for (const spec of match[1].split(',')) {
    const parts = /^\s*(\d*)\s*-\s*(\d*)\s*$/.exec(spec)
    if (parts === null || (parts[1] === '' && parts[2] === '')) return { kind: 'full' }
    if (parts[1] === '') {
      const suffix = Number(parts[2])
      if (suffix > 0 && size > 0) ranges.push({ start: Math.max(0, size - suffix), end: size - 1 })
      continue
    }
    const start = Number(parts[1])
    const end = parts[2] === '' ? size - 1 : Number(parts[2])
    if (parts[2] !== '' && end < start) return { kind: 'full' }
    if (start < size) ranges.push({ start, end: Math.min(end, size - 1) })
  }
  return ranges.length === 0 ? { kind: 'unsatisfiable' } : { kind: 'ranges', ranges }
}

/** Gives true to the first `times` calls of take(), false afterwards: the fault of the first attempts. */
export function createFaultCounter(times) {
  let used = 0
  return {
    take() {
      if (used >= times) return false
      used++
      return true
    },
    get used() {
      return used
    },
  }
}

/**
 * The body of a multipart/byteranges answer as segments: Buffers (the part headers and the closing
 * boundary) and file ranges `{ start, end }`. `length` is the exact Content-Length.
 * @param {{ start: number, end: number }[]} ranges
 * @param {number} size
 * @param {string} boundary
 * @param {string} type
 * @returns {{ segments: (Buffer | { start: number, end: number })[], length: number }}
 */
export function multipartSegments(ranges, size, boundary, type) {
  const segments = []
  ranges.forEach((range, index) => {
    const head = `${index === 0 ? '' : '\r\n'}--${boundary}\r\nContent-Type: ${type}\r\nContent-Range: bytes ${range.start}-${range.end}/${size}\r\n\r\n`
    segments.push(Buffer.from(head, 'latin1'), { start: range.start, end: range.end })
  })
  segments.push(Buffer.from(`\r\n--${boundary}--\r\n`, 'latin1'))
  return { segments, length: segmentsLength(segments) }
}

const segmentsLength = (segments) =>
  segments.reduce(
    (total, segment) => total + (Buffer.isBuffer(segment) ? segment.length : segment.end - segment.start + 1),
    0,
  )

/** The file a request path names inside `dir`, or null when it would leave the folder. */
export function resolveInside(dir, pathname) {
  let decoded
  try {
    decoded = decodeURIComponent(pathname)
  } catch {
    return null
  }
  if (decoded.includes('\0') || decoded.includes('\\')) return null
  const file = resolve(dir, `.${decoded.startsWith('/') ? decoded : `/${decoded}`}`)
  const inside = relative(resolve(dir), file)
  if (inside === '' || inside === '..' || inside.startsWith(`..${sep}`) || isAbsolute(inside)) return null
  return file
}

/** The options of a fault, checked. */
export function faultOptions(values, flags) {
  const integer = (name, fallback) => {
    const text = values[name]
    if (text === undefined) return fallback
    if (!/^\d+$/.test(text)) throw new UsageError(`${name} must be a whole number`)
    return Number(text)
  }
  const kind = values['--fault'] ?? null
  if (kind !== null && !FAULTS.includes(kind)) throw new UsageError(`--fault must be one of ${FAULTS.join(', ')}`)
  const times = integer('--times', 1)
  if (times < 1) throw new UsageError('--times must be 1 or more')
  if (kind === null) {
    for (const name of ['--times', '--target', '--after', '--at', '--retry-after']) {
      if (values[name] !== undefined) throw new UsageError(`${name} needs --fault`)
    }
    if (flags.has('--http-date')) throw new UsageError('--http-date needs --fault 429')
    return null
  }
  if (flags.has('--http-date') && kind !== '429') throw new UsageError('--http-date is for --fault 429 only')
  return {
    kind,
    times,
    target: values['--target'] ?? DEFAULT_TARGET[kind],
    after: integer('--after', DEFAULT_AFTER),
    at: integer('--at', null),
    retryAfter: integer('--retry-after', DEFAULT_RETRY_AFTER),
    httpDate: flags.has('--http-date'),
  }
}

const time = (now) => new Date(now()).toTimeString().slice(0, 8)
const asJsonFile = (value) => Buffer.from(`${JSON.stringify(value, null, 2)}\n`)

/** The agents.json an agents-older or agents-protocol fault serves instead of `bytes`. */
export function alteredManifest(kind, bytes) {
  const manifest = JSON.parse(bytes.toString('utf8'))
  if (manifest === null || typeof manifest !== 'object' || !Array.isArray(manifest.agents)) {
    throw new Error('not an agents manifest')
  }
  if (kind === 'agents-older') return asJsonFile({ ...manifest, generatedAt: OLDER_GENERATED_AT })
  return asJsonFile({
    ...manifest,
    agents: manifest.agents.map((agent) => ({ ...agent, protocol: [FOREIGN_PROTOCOL] })),
  })
}

/** The agents.json.sig of an agents-signature fault: the same JSON, its decoded signature bytes altered. */
export function tamperedSignature(bytes) {
  const json = JSON.parse(bytes.toString('utf8'))
  if (json === null || typeof json !== 'object' || typeof json.signature !== 'string') {
    throw new Error('not a signature file')
  }
  const raw = Buffer.from(json.signature, 'base64')
  if (raw.length !== 64) throw new Error('its signature is not 64 bytes')
  raw[0] ^= 0xff
  return asJsonFile({ ...json, signature: raw.toString('base64') })
}

/**
 * The agents.json.sig of an agents-older or agents-protocol fault: signed with `signingKey` for the
 * manifest that fault serves, the product and appVersion being those of the .sig on disk.
 */
export function resignedSignature(kind, signatureBytes, manifestBytes, signingKey) {
  const served = JSON.parse(signatureBytes.toString('utf8'))
  if (served === null || typeof served !== 'object' || typeof served.product !== 'string') {
    throw new Error('not an agents signature')
  }
  if (typeof served.appVersion !== 'string') throw new Error('not an agents signature')
  const manifest = alteredManifest(kind, manifestBytes)
  return asJsonFile(
    buildAgentsSignature(signingKey, { version: served.appVersion, manifestBytes: manifest, product: served.product }),
  )
}

/**
 * The feed server (not listening yet): serves `dir`, applies `fault` (faultOptions) and calls `log`
 * with one line per request. `now` gives the time in milliseconds (tests fix it). `signingKey` (a
 * private KeyObject, a TEST key) signs the manifests of agents-older and agents-protocol again.
 * @param {{ dir: string, fault?: ReturnType<typeof faultOptions>, log?: (line: string) => void, now?: () => number, signingKey?: import('node:crypto').KeyObject | null }} options
 */
export function createFeedServer({ dir, fault = null, log = console.log, now = Date.now, signingKey = null }) {
  if (fault !== null && SIGNED_AGAIN_FAULTS.includes(fault.kind) && signingKey === null) {
    throw new Error(`--fault ${fault.kind} needs a signing key (a test key) to sign agents.json again`)
  }
  const counter = fault === null ? null : createFaultCounter(fault.times)
  // agents-older and agents-protocol: the signature has its own count, apart from the manifest's.
  const signatureCounter = fault === null ? null : createFaultCounter(fault.times)
  const root = resolve(dir)

  return createServer((request, response) => {
    const url = new URL(request.url ?? '/', `http://${HOST}`)
    const range = request.headers.range
    const state = { sent: 0 }
    let note = ''
    let finished = false
    const report = (status, extra = '') =>
      log(
        `${time(now)} ${request.method ?? '?'} ${url.pathname}${range === undefined ? '' : ` range=${range.length > 60 ? `${range.slice(0, 57)}...` : range}`} -> ${status} ${state.sent} bytes${note}${extra}`,
      )
    response.on('finish', () => {
      finished = true
      report(response.statusCode)
    })
    response.on('close', () => {
      if (!finished) report(response.statusCode, ' (closed before the end)')
    })
    const simple = (status, headers, body) => {
      const bytes = Buffer.from(body)
      response.writeHead(status, {
        'Content-Type': 'text/plain; charset=utf-8',
        'Content-Length': bytes.length,
        ...headers,
      })
      state.sent = request.method === 'HEAD' ? 0 : bytes.length
      response.end(request.method === 'HEAD' ? undefined : bytes)
    }

    if (request.method !== 'GET' && request.method !== 'HEAD') {
      simple(405, { Allow: 'GET, HEAD' }, 'method not allowed\n')
      return
    }
    const targeted = fault !== null && url.pathname.endsWith(fault.target)
    if (targeted && (fault.kind === '429' || fault.kind === '403') && counter.take()) {
      const resetAt = Math.floor(now() / 1000) + fault.retryAfter
      note = ` [fault ${fault.kind} ${counter.used}/${fault.times}]`
      if (fault.kind === '429') {
        const retryAfter = fault.httpDate
          ? new Date(now() + fault.retryAfter * 1000).toUTCString()
          : String(fault.retryAfter)
        simple(429, { 'Retry-After': retryAfter }, 'too many requests (test feed)\n')
      } else {
        simple(
          403,
          { 'x-ratelimit-limit': '60', 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(resetAt) },
          '{"message":"API rate limit exceeded (test feed)"}\n',
        )
      }
      return
    }
    if (targeted && fault.kind === 'agents-redirect' && counter.take()) {
      // The same server under another host name: a client that followed it would get the file.
      const other = (request.headers.host ?? '').startsWith('localhost') ? '127.0.0.1' : 'localhost'
      const location = `http://${other}:${request.socket.localPort}${url.pathname}${url.search}`
      note = ` [fault agents-redirect ${counter.used}/${fault.times} to ${location}]`
      simple(302, { Location: location }, `moved to ${location} (test feed)\n`)
      return
    }

    const file = resolveInside(root, url.pathname)
    let size = -1
    if (file !== null) {
      try {
        const stat = statSync(file)
        if (stat.isFile()) size = stat.size
      } catch {
        // missing: 404 below
      }
    }
    if (size < 0) {
      simple(404, {}, 'not found\n')
      return
    }

    const type = CONTENT_TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream'

    // The faults of an agents pack that serve other bytes than the file's, whole (a Range is ignored).
    const altered = alteredContent(fault, url.pathname, file, { counter, signatureCounter, signingKey })
    if (altered !== null && altered.counter.used < fault.times) {
      let bytes = null
      try {
        bytes = altered.make()
      } catch (error) {
        note = ` [fault ${fault.kind} not applied: ${error instanceof Error ? error.message : String(error)}]`
      }
      if (bytes !== null && altered.counter.take()) {
        note = ` [fault ${fault.kind} ${altered.what} ${altered.counter.used}/${fault.times}]`
        response.writeHead(200, { 'Content-Type': type, 'Content-Length': bytes.length, 'Cache-Control': 'no-store' })
        state.sent = request.method === 'HEAD' ? 0 : bytes.length
        response.end(request.method === 'HEAD' ? undefined : bytes)
        return
      }
    }

    const asked = parseRange(range, size)
    if (asked.kind === 'unsatisfiable') {
      simple(416, { 'Content-Range': `bytes */${size}` }, 'range not satisfiable\n')
      return
    }
    const headers = { 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store' }
    let status = 200
    let body
    if (asked.kind === 'full') {
      body = { segments: [{ start: 0, end: size - 1 }], length: size }
      if (size === 0) body = { segments: [], length: 0 }
      headers['Content-Type'] = type
    } else if (asked.ranges.length === 1) {
      const [only] = asked.ranges
      status = 206
      body = { segments: [only], length: only.end - only.start + 1 }
      headers['Content-Type'] = type
      headers['Content-Range'] = `bytes ${only.start}-${only.end}/${size}`
    } else {
      status = 206
      const boundary = randomBytes(12).toString('hex')
      body = multipartSegments(asked.ranges, size, boundary, type)
      headers['Content-Type'] = `multipart/byteranges; boundary=${boundary}`
    }
    headers['Content-Length'] = body.length
    response.writeHead(status, headers)
    if (request.method === 'HEAD') {
      response.end()
      return
    }

    // The fault of this request, if it applies to it.
    let limit = null
    let corruptAt = null
    if (targeted && (fault.kind === 'stall' || fault.kind === 'cut') && body.length > fault.after && counter.take()) {
      limit = fault.after
      note = ` [fault ${fault.kind} after ${fault.after} bytes ${counter.used}/${fault.times}]`
    }
    if (targeted && fault.kind === 'corrupt') {
      const at = fault.at ?? Math.floor(size / 2)
      const covered = body.segments.some(
        (segment) => !Buffer.isBuffer(segment) && segment.start <= at && at <= segment.end,
      )
      if (at < size && covered && counter.take()) {
        corruptAt = at
        note = ` [fault corrupt byte ${at} ${counter.used}/${fault.times}]`
      }
    }

    writeBody(response, file, body.segments, state, { limit, corruptAt, kind: fault?.kind }).then(
      (stopped) => {
        if (stopped === 'stall')
          log(`${time(now)}   stalled ${url.pathname} after ${state.sent} bytes, socket kept open`)
        if (stopped === 'cut') log(`${time(now)}   cut ${url.pathname} after ${state.sent} bytes`)
      },
      (error) => {
        log(
          `${time(now)}   error while sending ${url.pathname}: ${error instanceof Error ? error.message : String(error)}`,
        )
        response.destroy()
      },
    )
  })
}

/**
 * The altered answer of an agents fault for the file at `pathname`, or null when none applies:
 * { counter, what, make() } where make() gives the bytes to serve instead of the file's.
 */
function alteredContent(fault, pathname, file, { counter, signatureCounter, signingKey }) {
  if (fault === null) return null
  if (fault.kind === 'agents-signature' && pathname.endsWith(fault.target)) {
    return { counter, what: 'signature altered', make: () => tamperedSignature(readFileSync(file)) }
  }
  if (!SIGNED_AGAIN_FAULTS.includes(fault.kind)) return null
  if (pathname.endsWith(`${fault.target}${SIGNATURE_SUFFIX}`)) {
    return {
      counter: signatureCounter,
      what: 'signature made again',
      make: () =>
        resignedSignature(
          fault.kind,
          readFileSync(file),
          readFileSync(file.slice(0, -SIGNATURE_SUFFIX.length)),
          signingKey,
        ),
    }
  }
  if (pathname.endsWith(fault.target)) {
    return { counter, what: 'manifest altered', make: () => alteredManifest(fault.kind, readFileSync(file)) }
  }
  return null
}

/**
 * Writes the segments, honouring backpressure, counting the bytes in `state.sent`; stops for a stall
 * or a cut. Resolves with 'stall', 'cut', 'closed' (by the client) or null (sent whole).
 */
async function writeBody(response, file, segments, state, { limit, corruptAt, kind }) {
  const closed = new Promise((done) => response.once('close', () => done('closed')))
  const write = async (chunk) => {
    state.sent += chunk.length
    if (!response.write(chunk)) {
      const outcome = await Promise.race([closed, new Promise((done) => response.once('drain', () => done('drain')))])
      if (outcome === 'closed') return false
    }
    return !response.destroyed
  }
  for (const segment of segments) {
    const chunks = Buffer.isBuffer(segment)
      ? [{ chunk: segment, offset: null }]
      : readChunks(file, segment.start, segment.end)
    for await (const { chunk: original, offset } of chunks) {
      let chunk = original
      if (corruptAt !== null && offset !== null && offset <= corruptAt && corruptAt < offset + chunk.length) {
        chunk = Buffer.from(chunk)
        chunk[corruptAt - offset] ^= 0xff
      }
      if (limit !== null && state.sent + chunk.length >= limit) {
        const head = chunk.subarray(0, limit - state.sent)
        if (kind === 'cut') {
          // The bytes before the cut (and the headers) must leave first: destroy() drops what is queued.
          state.sent += head.length
          await new Promise((done) => {
            if (head.length === 0) response.flushHeaders()
            response.write(head, () => done())
          })
          response.socket?.destroy()
          return 'cut'
        }
        if (head.length > 0) await write(head)
        return 'stall' // nothing more is written; the socket stays open
      }
      if (!(await write(chunk))) return 'closed'
    }
  }
  response.end()
  return null
}

async function* readChunks(file, start, end) {
  let offset = start
  for await (const chunk of createReadStream(file, { start, end, highWaterMark: 64 * 1024 })) {
    yield { chunk, offset }
    offset += chunk.length
  }
}

export async function main(argv, ctx) {
  return guarded(USAGE, ctx, async () => {
    const { values, flags, positional } = parseArgs(argv, {
      values: ['--dir', '--port', '--fault', '--times', '--target', '--after', '--at', '--retry-after'],
      flags: ['--http-date'],
    })
    if (positional.length > 0) throw new UsageError(`unexpected argument ${positional[0]}`)
    if (values['--dir'] === undefined) throw new UsageError('--dir is required')
    const dir = resolve(ctx.root, values['--dir'])
    try {
      if (!statSync(dir).isDirectory()) throw new Error()
    } catch {
      throw new UsageError(`--dir ${dir} is not a folder`)
    }
    const port = values['--port'] === undefined ? DEFAULT_PORT : Number(values['--port'])
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new UsageError('--port must be 1 to 65535')
    const fault = faultOptions(values, flags)
    let signingKey = null
    if (fault !== null && SIGNED_AGAIN_FAULTS.includes(fault.kind)) {
      signingKey = readSigningKey(ctx.env)
      const keyId = keyIdOf(publicKeyBase64(signingKey))
      if (readReleaseKeys(ctx.root).some((key) => key.keyId === keyId)) {
        throw new ReleaseError(
          `the signing key (${keyId}) is a release key of releaseKeys.json: the test feed signs only with a test key`,
        )
      }
    }
    const server = createFeedServer({ dir, fault, log: ctx.log, signingKey })
    await new Promise((done, fail) => {
      server.once('error', fail)
      server.listen(port, HOST, done)
    })
    ctx.log(`test feed: http://${HOST}:${port}/ serving ${dir}`)
    ctx.log(
      fault === null
        ? 'no fault'
        : `fault ${fault.kind} on paths ending with "${fault.target}" for the first ${fault.times} matching request(s)`,
    )
    ctx.log('Ctrl+C stops it')
    await new Promise((done) => {
      process.once('SIGINT', () => {
        server.close(() => done())
        server.closeAllConnections()
      })
    })
    ctx.log('test feed stopped')
    return 0
  })
}

runAsScript(import.meta.url, main)
