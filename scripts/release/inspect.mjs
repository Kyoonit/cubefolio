// Inspection of the packaged application and of its installer (wave 10, lot D; docs/RELEASE_GUIDE.md,
// section 3: nothing from the game in the installer, I-4; docs/AGENT_PROTOCOL.md, section 8: no
// fake agent in the package). Dependency-free: the asar header is read here.
//
//   node scripts/release/inspect.mjs <unpacked app folder> [--installer <Setup.exe>] [--out inventory.json]
//        [--allow-test] [--7za <7za.exe>]
//
// It lists every file with its size by category and exits 1 when the package holds:
//   - a .jar outside resources/agents, a jar there that agents.json does not list, a listed jar that
//     is missing or whose SHA-256 differs, or any other file in resources/agents;
//   - a Minecraft file (assets/minecraft, *.mcmeta, client.jar, versions/<v>/<v>.jar|json, worlds),
//     a mod loader (fabric-loader, quilt-loader, forge, neoforge, optifine…) or a Java runtime
//     (java.exe, javaw.exe, jre/, jdk/, jvm.dll, a `release` file);
//   - an image (png, jpg, …) anywhere, except the installer's own icons (IMAGE_ALLOWED);
//   - a node_modules folder, out-e2e, the engine test entry point or the fake agent (identifiers that
//     only the test build writes into its bundle: TEST_MARKERS), the test config of the updates;
//   - a build made with a local test of the updates (MAS_UPDATE_TEST_CONFIG: a feed on this computer
//     or a build-info key marked `test`), unless --allow-test is given.
// With --installer the installer's own archive is listed (7-Zip: the one electron-builder caches, or
// --7za / MAS_7ZA / 7z on the PATH) and the same path rules apply to every file in it.
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  closeSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  readSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

/** Identifiers written into a bundle only by the test build (src/engine/testing, session/testing). */
export const TEST_MARKERS = [
  'MAS_E2E_RENDER_DELAY_MS',
  'createTestBackend',
  'FakeAgent',
  'fakeAgent',
  'fakeGame',
  'e2e-synthetic',
  'TEST_AGENT',
]
/** A feed on this computer built in by MAS_UPDATE_TEST_CONFIG (apps/desktop/electron.vite.config.ts). */
const UPDATE_TEST_FEED = /feedUrl["']?\s*:\s*["']https?:\/\/(?:127\.0\.0\.1|localhost|\[::1\])/
const SCANNED_EXTENSIONS = /\.(?:js|cjs|mjs|json|html)$/i
const MAX_SCANNED_BYTES = 32 * 1024 * 1024

const FORBIDDEN_PATHS = [
  [/(^|\/)assets\/minecraft(\/|$)/i, 'Minecraft asset folder (assets/minecraft)'],
  [/\.mcmeta$/i, 'Minecraft .mcmeta file'],
  [/(^|\/)client\.jar$/i, 'Minecraft client.jar'],
  [/(^|\/)versions\/[^/]+\/[^/]+\.(?:jar|json)$/i, 'Minecraft versions/<id>/ file'],
  [/(^|\/)\.minecraft(\/|$)/i, '.minecraft folder'],
  [/\.(?:mca|nbt)$/i, 'Minecraft world data'],
  [
    /(^|\/)(?:fabric-loader|fabric-installer|quilt-loader|quilt-installer|neoforge|optifine|liteloader)[^/]*$/i,
    'mod loader',
  ],
  [/(^|\/)forge-[^/]*(?:installer|universal|client)[^/]*$/i, 'mod loader (Forge)'],
  [/(^|\/)(?:javaw?|javac|jshell)\.exe$/i, 'Java runtime executable'],
  [/(^|\/)(?:jre|jdk|jvm)[^/]*\//i, 'Java runtime folder'],
  [/(^|\/)(?:jvm\.dll|libjvm\.so)$/i, 'Java virtual machine library'],
  [/(^|\/)release$/, 'Java runtime `release` file'],
  [/(^|\/)node_modules(\/|$)/, 'node_modules'],
  [/(^|\/)out-e2e(\/|$)/, 'out-e2e (test build)'],
  [/(^|\/)(?:testBackend|fakeAgent|fakeGame)[^/]*$/i, 'test backend or fake agent file'],
  [/(^|\/)engine\/testing(\/|$)/, 'engine test entry point folder'],
]

const posix = (value) => value.split(path.sep).join('/')
const sha256Of = (buffer) => createHash('sha256').update(buffer).digest('hex')

/** Every file under `root`: [{ path (posix, relative), size }]. */
function walk(root) {
  const files = []
  const visit = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) visit(full)
      else if (entry.isFile()) files.push({ path: posix(path.relative(root, full)), size: statSync(full).size })
    }
  }
  visit(root)
  return files
}

/** The header of an asar archive: [{ path, size, offset, unpacked }] and where the data starts. */
export function readAsarHeader(file) {
  const fd = openSync(file, 'r')
  try {
    const prefix = Buffer.alloc(16)
    if (readSync(fd, prefix, 0, 16, 0) !== 16) throw new Error(`${file}: too short to be an asar archive`)
    const headerSize = prefix.readUInt32LE(4)
    const jsonLength = prefix.readUInt32LE(12)
    if (prefix.readUInt32LE(0) !== 4 || jsonLength > headerSize) throw new Error(`${file}: not an asar archive`)
    const json = Buffer.alloc(jsonLength)
    readSync(fd, json, 0, jsonLength, 16)
    const tree = JSON.parse(json.toString('utf8'))
    const entries = []
    const visit = (node, prefixPath) => {
      for (const [name, child] of Object.entries(node.files ?? {})) {
        const full = prefixPath === '' ? name : `${prefixPath}/${name}`
        if (child.files !== undefined) visit(child, full)
        else
          entries.push({
            path: full,
            size: child.size ?? 0,
            offset: Number(child.offset ?? 0),
            unpacked: child.unpacked === true,
          })
      }
    }
    visit(tree, '')
    return { entries, dataOffset: 8 + headerSize, headerBytes: 8 + headerSize }
  } finally {
    closeSync(fd)
  }
}

function readAsarFile(file, header, entry) {
  const fd = openSync(file, 'r')
  try {
    const buffer = Buffer.alloc(entry.size)
    readSync(fd, buffer, 0, entry.size, header.dataOffset + entry.offset)
    return buffer
  } finally {
    closeSync(fd)
  }
}

function categoryOf(where, file) {
  if (where === 'asar') {
    if (file.startsWith('out/main/')) return 'app: main process and engine'
    if (file.startsWith('out/preload/')) return 'app: preload'
    if (file.startsWith('out/renderer/')) return 'app: window (renderer)'
    if (file === 'package.json') return 'app: package.json'
    return 'app: other'
  }
  if (file === 'resources/app.asar') return 'app archive (app.asar)'
  if (file.startsWith('resources/agents/')) return 'capture agents'
  if (file.startsWith('resources/licenses/')) return 'licenses'
  if (file.startsWith('resources/')) return 'resources: other'
  return 'electron runtime'
}

/**
 * Images: none in the package (I-4: no texture, no render), wherever it lies and whatever its name,
 * except the icons of the installer that electron-builder may add (IMAGE_ALLOWED), as hygiene:check
 * does for the repository. The application's own icon is a resource of its executable, not a file.
 */
const IMAGE_FILE = /\.(?:png|apng|jpe?g|gif|webp|avif|bmp|dib|tga|tiff?|ico|icns|psd|dds|exr|hdr|qoi|jxl)$/i
const IMAGE_ALLOWED = [/^(?:\$PLUGINSDIR\/)?(?:installerIcon|uninstallerIcon|installerHeaderIcon|icon)\.ico$/i]

/** The path rules, applied to one file path of the package or of the installer. */
export function pathProblems(file, where) {
  const problems = []
  for (const [pattern, label] of FORBIDDEN_PATHS) {
    if (pattern.test(file)) problems.push(`${where}${file}: ${label}`)
  }
  if (IMAGE_FILE.test(file) && !IMAGE_ALLOWED.some((allowed) => allowed.test(file)))
    problems.push(`${where}${file}: an image (no texture or render of the game in the package, I-4)`)
  return problems
}

/** Checks resources/agents against agents.json: exactly the listed jars, each with its SHA-256. */
function agentProblems(appDir, diskFiles) {
  const problems = []
  const agents = []
  const manifestPath = path.join(appDir, 'resources', 'agents', 'agents.json')
  const present = diskFiles
    .filter((file) => file.path.startsWith('resources/agents/'))
    .map((file) => file.path.slice('resources/agents/'.length))
  if (!existsSync(manifestPath)) {
    problems.push('resources/agents/agents.json is missing')
    return { problems, agents }
  }
  let listed
  try {
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
    listed = manifest.agents.map((agent) => ({
      family: agent.family,
      file: agent.jar.file,
      sha256: agent.jar.sha256,
      size: agent.jar.size,
    }))
  } catch (error) {
    problems.push(`resources/agents/agents.json is not readable: ${error.message}`)
    return { problems, agents }
  }
  if (listed.length === 0) problems.push('resources/agents/agents.json lists no agent')
  const names = new Set(listed.map((jar) => jar.file))
  for (const jar of listed) {
    const file = path.join(appDir, 'resources', 'agents', jar.file)
    if (!existsSync(file)) {
      problems.push(`resources/agents/${jar.file}: listed in agents.json but missing`)
      continue
    }
    const bytes = readFileSync(file)
    const actual = sha256Of(bytes)
    if (actual !== jar.sha256)
      problems.push(`resources/agents/${jar.file}: SHA-256 ${actual} differs from agents.json (${jar.sha256})`)
    if (typeof jar.size === 'number' && bytes.length !== jar.size)
      problems.push(`resources/agents/${jar.file}: ${bytes.length} bytes, agents.json says ${jar.size}`)
    agents.push({ family: jar.family, file: jar.file, sha256: actual, size: bytes.length })
  }
  for (const name of present) {
    if (name === 'agents.json' || names.has(name)) continue
    problems.push(
      name.endsWith('.jar')
        ? `resources/agents/${name}: a jar that agents.json does not list`
        : `resources/agents/${name}: not part of the package (only agents.json and its jars)`,
    )
  }
  return { problems, agents }
}

/** 7-Zip: --7za, MAS_7ZA, the copy electron-builder caches, then 7z / 7za on the PATH. */
export function find7za(explicit) {
  const candidates = [explicit, process.env['MAS_7ZA']].filter((value) => value !== undefined && value !== '')
  const cache = path.join(
    process.env['LOCALAPPDATA'] ?? path.join(os.homedir(), 'AppData', 'Local'),
    'electron-builder',
    'Cache',
  )
  try {
    for (const folder of readdirSync(cache)) {
      if (!folder.startsWith('7zip')) continue
      const root = path.join(cache, folder)
      for (const sub of readdirSync(root)) candidates.push(path.join(root, sub, 'bin', '7za.exe'))
    }
  } catch {
    // no cache
  }
  for (const candidate of candidates) if (existsSync(candidate)) return candidate
  for (const name of ['7z', '7za']) if (spawnSync(name, ['-h'], { stdio: 'ignore' }).status === 0) return name
  return null
}

/** The paths listed by `7za l -slt`: file entries only. */
export function parseSevenZipList(output) {
  const files = []
  for (const block of output.split(/\r?\n\r?\n/)) {
    const fields = Object.fromEntries(
      block
        .split(/\r?\n/)
        .map((line) => /^([A-Za-z ]+) = (.*)$/.exec(line))
        .filter((match) => match !== null)
        .map((match) => [match[1], match[2]]),
    )
    if (fields['Path'] === undefined || fields['Size'] === undefined) continue
    if (fields['Folder'] === '+' || /^D/.test(fields['Attributes'] ?? '')) continue
    files.push({ path: fields['Path'].replace(/\\/g, '/'), size: Number(fields['Size'] ?? 0) })
  }
  return files
}

/** The files of the installer: its NSIS archive, and the app-64.7z payload inside it. */
function installerEntries(installer, sevenZip) {
  const list = (archive) => {
    const result = spawnSync(sevenZip, ['l', '-slt', archive], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 })
    if (result.status !== 0) throw new Error(`7-Zip could not list ${archive}: ${result.stderr || result.stdout}`)
    return parseSevenZipList(result.stdout)
  }
  const outer = list(installer)
  const payload = outer.find((entry) => /(^|\/)app-(?:64|32|arm64)\.7z$/.test(entry.path))
  // electron-builder appends the files to the installer as a 7z archive (listed directly); an
  // installer that wraps them in app-<arch>.7z is opened one level further.
  if (payload === undefined) return { outer, inner: [], payload: null }
  const scratch = mkdtempSync(path.join(os.tmpdir(), 'mas-inspect-'))
  try {
    const extract = spawnSync(sevenZip, ['x', installer, `-o${scratch}`, payload.path, '-y'], {
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    })
    if (extract.status !== 0)
      throw new Error(`7-Zip could not extract ${payload.path}: ${extract.stderr || extract.stdout}`)
    const inner = list(path.join(scratch, ...payload.path.split('/')))
    return { outer, inner, payload: payload.path }
  } finally {
    rmSync(scratch, { recursive: true, force: true })
  }
}

/**
 * Inspects an unpacked application folder (apps/desktop/dist/win-unpacked) and, when given, its installer.
 * Returns { inventory, problems, notes }; nothing is written.
 */
export function inspectPackage({ appDir, installer, allowTest = false, sevenZip }) {
  const problems = []
  const notes = []
  const root = path.resolve(appDir)
  if (!existsSync(root) || !statSync(root).isDirectory()) throw new Error(`${root} is not a folder`)
  const diskFiles = walk(root)
  const files = diskFiles.map((file) => ({ ...file, where: 'disk', category: categoryOf('disk', file.path) }))

  // A jar anywhere but resources/agents, and every path rule, on disk.
  for (const file of diskFiles) {
    if (/\.jar$/i.test(file.path) && !file.path.startsWith('resources/agents/'))
      problems.push(`${file.path}: a .jar outside resources/agents`)
    problems.push(...pathProblems(file.path, ''))
  }
  const agentCheck = agentProblems(root, diskFiles)
  problems.push(...agentCheck.problems)

  // The asar archive: header, then every file in it.
  const asarFile = path.join(root, 'resources', 'app.asar')
  let asar = null
  const scanned = []
  if (!existsSync(asarFile)) {
    problems.push('resources/app.asar is missing (the application is not packed in an archive)')
  } else {
    const header = readAsarHeader(asarFile)
    asar = {
      file: 'resources/app.asar',
      bytes: statSync(asarFile).size,
      files: header.entries.length,
      headerBytes: header.headerBytes,
    }
    for (const entry of header.entries) {
      files.push({
        path: `resources/app.asar!/${entry.path}`,
        size: entry.size,
        where: 'asar',
        category: categoryOf('asar', entry.path),
      })
      if (/\.jar$/i.test(entry.path)) problems.push(`app.asar!/${entry.path}: a .jar inside the application archive`)
      problems.push(...pathProblems(entry.path, 'app.asar!/'))
      if (entry.unpacked) notes.push(`app.asar!/${entry.path} is unpacked (app.asar.unpacked)`)
      if (SCANNED_EXTENSIONS.test(entry.path) && entry.size <= MAX_SCANNED_BYTES && !entry.unpacked) {
        scanned.push({ name: entry.path, text: readAsarFile(asarFile, header, entry).toString('utf8') })
      }
    }
    for (const required of [
      'out/main/index.js',
      'out/main/engine.js',
      'out/preload/index.cjs',
      'out/renderer/index.html',
      'package.json',
    ]) {
      if (!header.entries.some((entry) => entry.path === required)) problems.push(`app.asar!/${required} is missing`)
    }
  }
  // Loose copies of the application beside the archive would defeat onlyLoadAppFromAsar.
  if (diskFiles.some((file) => file.path.startsWith('resources/app/')))
    problems.push('resources/app/ exists beside app.asar (the application is not archived)')
  if (!diskFiles.some((file) => file.path.startsWith('resources/licenses/')))
    problems.push('resources/licenses/ is missing')
  // MIT and ISC code ships in the bundles: its notices must travel with it (wave 11, SEC-02).
  const notices = diskFiles.find((file) => file.path === 'resources/licenses/THIRD_PARTY_NOTICES.txt')
  if (notices === undefined) problems.push('resources/licenses/THIRD_PARTY_NOTICES.txt is missing')
  else if (!(notices.size > 0)) problems.push('resources/licenses/THIRD_PARTY_NOTICES.txt is empty')

  // Identifiers of the test build, and of a local test of the updates, in the bundle.
  let testFeed = false
  for (const item of scanned) {
    if (/^out\/(?:main|preload)\//.test(item.name)) {
      for (const marker of TEST_MARKERS) {
        if (item.text.includes(marker))
          problems.push(`app.asar!/${item.name}: contains "${marker}" (test engine or fake agent)`)
      }
    }
    if (UPDATE_TEST_FEED.test(item.text)) {
      testFeed = true
      const message = `app.asar!/${item.name}: a local update test is built in (feed on this computer, MAS_UPDATE_TEST_CONFIG)`
      if (allowTest) notes.push(`${message}; allowed by --allow-test`)
      else problems.push(`${message}; such a build is never published (use --allow-test for a local test)`)
    }
    if (/(?:^|\/)build-info\.json$/.test(item.name)) {
      try {
        const info = JSON.parse(item.text)
        const flagged = (info.keys ?? info.updateKeys ?? []).some((key) => key?.test === true)
        if (flagged || info.updateTest === true) {
          testFeed = true
          if (allowTest) notes.push(`${item.name} marks a test build; allowed by --allow-test`)
          else problems.push(`${item.name} marks a test build (keys of the update test); never published`)
        }
      } catch (error) {
        problems.push(
          `app.asar!/${item.name} is unreadable or invalid (${error.message}); it is what flags a test build`,
        )
      }
    }
  }
  const buildInfoOnDisk = path.join(root, 'resources', 'build-info.json')
  if (existsSync(buildInfoOnDisk)) {
    try {
      const info = JSON.parse(readFileSync(buildInfoOnDisk, 'utf8'))
      if ((info.keys ?? info.updateKeys ?? []).some((key) => key?.test === true) || info.updateTest === true) {
        testFeed = true
        if (allowTest) notes.push('resources/build-info.json marks a test build; allowed by --allow-test')
        else problems.push('resources/build-info.json marks a test build; never published')
      }
    } catch (error) {
      problems.push(
        `resources/build-info.json is unreadable or invalid (${error.message}); it is what flags a test build`,
      )
    }
  }

  // The installer, when given.
  let installerFacts = null
  if (installer !== undefined) {
    const file = path.resolve(installer)
    if (!existsSync(file)) {
      problems.push(`${file}: the installer does not exist`)
    } else {
      const bytes = readFileSync(file)
      installerFacts = {
        file: path.basename(file),
        bytes: bytes.length,
        sha256: sha256Of(bytes),
        entries: 0,
        payload: null,
      }
      const tool = sevenZip ?? find7za()
      if (tool === null) {
        problems.push(
          'the installer cannot be inspected: 7-Zip was not found (--7za, MAS_7ZA, the electron-builder cache or the PATH)',
        )
      } else {
        try {
          const { outer, inner, payload } = installerEntries(file, tool)
          installerFacts.entries = outer.length + inner.length
          installerFacts.payload = payload
          const packedFiles = [...outer, ...inner]
          if (packedFiles.length === 0)
            problems.push('the installer lists no file (is it an NSIS installer built by electron-builder?)')
          for (const entry of [...outer, ...inner]) {
            if (/\.jar$/i.test(entry.path) && !/(^|\/)resources\/agents\//.test(entry.path))
              problems.push(`installer: ${entry.path}: a .jar outside resources/agents`)
            if (entry.path.startsWith('$PLUGINSDIR/') || /^\[NSIS\]/.test(entry.path)) continue
            problems.push(...pathProblems(entry.path, 'installer: '))
          }
          // The jars of the installer are the ones of the folder, no more and no fewer.
          const packed = packedFiles
            .filter((entry) => /(^|\/)resources\/agents\/[^/]+$/.test(entry.path))
            .map((entry) => entry.path.split('/').pop())
            .sort()
          const expected = diskFiles
            .filter((file) => file.path.startsWith('resources/agents/'))
            .map((file) => file.path.split('/').pop())
            .sort()
          if (JSON.stringify(packed) !== JSON.stringify(expected))
            problems.push(
              `installer: resources/agents holds [${packed.join(', ')}], the unpacked folder holds [${expected.join(', ')}]`,
            )
          const packedAsar = packedFiles.find((entry) => /(^|\/)resources\/app\.asar$/.test(entry.path))
          if (packedAsar === undefined) problems.push('installer: resources/app.asar is missing from the payload')
          else if (asar !== null && packedAsar.size !== asar.bytes)
            problems.push(`installer: app.asar is ${packedAsar.size} bytes, the unpacked folder's is ${asar.bytes}`)
        } catch (error) {
          problems.push(`the installer cannot be inspected: ${error.message}`)
        }
      }
    }
  }

  const categories = {}
  for (const file of files) {
    const bucket = (categories[file.category] ??= { files: 0, bytes: 0 })
    bucket.files += 1
    bucket.bytes += file.size
  }
  const onDisk = files.filter((file) => !file.path.includes('.asar!/'))
  const inventory = {
    format: 'mas.package-inventory',
    version: '1.0',
    appDir: root,
    // The files on disk: the files inside app.asar are listed (and in their categories) but the
    // archive that holds them is already counted.
    totals: { files: onDisk.length, bytes: onDisk.reduce((sum, file) => sum + file.size, 0) },
    categories,
    asar,
    agents: agentCheck.agents,
    updateTestBuild: testFeed,
    installer: installerFacts,
    problems,
    notes,
    files: files.map((file) => ({ path: file.path, size: file.size, category: file.category })),
  }
  return { inventory, problems, notes }
}

function parseArguments(argv) {
  const options = { appDir: undefined, installer: undefined, out: undefined, allowTest: false, sevenZip: undefined }
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === '--installer') options.installer = argv[++index]
    else if (arg === '--out') options.out = argv[++index]
    else if (arg === '--7za') options.sevenZip = argv[++index]
    else if (arg === '--allow-test') options.allowTest = true
    else if (arg.startsWith('--')) throw new Error(`unknown option ${arg}`)
    else if (options.appDir === undefined) options.appDir = arg
    else throw new Error(`unexpected argument ${arg}`)
  }
  if (options.appDir === undefined)
    throw new Error(
      'usage: inspect.mjs <unpacked app folder> [--installer <file>] [--out <inventory.json>] [--allow-test] [--7za <7za.exe>]',
    )
  return options
}

const mebibytes = (bytes) => `${(bytes / 1048576).toFixed(1)} MiB`

if (process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const options = parseArguments(process.argv.slice(2))
    const { inventory, problems, notes } = inspectPackage(options)
    if (options.out !== undefined) {
      mkdirSync(path.dirname(path.resolve(options.out)), { recursive: true })
      writeFileSync(options.out, `${JSON.stringify(inventory, null, 2)}\n`)
    }
    console.log(
      `Package ${inventory.appDir}: ${inventory.totals.files} files on disk, ${mebibytes(inventory.totals.bytes)}` +
        (inventory.asar === null ? '' : ` (app.asar holds ${inventory.asar.files} more, listed by category)`),
    )
    for (const [name, bucket] of Object.entries(inventory.categories).sort(([, a], [, b]) => b.bytes - a.bytes)) {
      console.log(
        `  ${name.padEnd(32)} ${String(bucket.files).padStart(5)} files  ${mebibytes(bucket.bytes).padStart(10)}`,
      )
    }
    if (inventory.agents.length > 0)
      console.log(`  agents: ${inventory.agents.map((agent) => agent.family).join(', ')}`)
    if (inventory.installer !== null)
      console.log(
        `Installer ${inventory.installer.file}: ${mebibytes(inventory.installer.bytes)}, sha256 ${inventory.installer.sha256}, ${inventory.installer.entries} entries listed`,
      )
    for (const note of notes) console.log(`note: ${note}`)
    if (problems.length > 0) {
      console.error(`\nInspection FAILED: ${problems.length} problem(s)`)
      for (const problem of problems) console.error(`  - ${problem}`)
      process.exit(1)
    }
    console.log(
      'Inspection passed: no game file, no loader, no Java runtime, no test engine, no fake agent; every agent jar matches agents.json.',
    )
  } catch (error) {
    console.error(error.message)
    process.exit(2)
  }
}
