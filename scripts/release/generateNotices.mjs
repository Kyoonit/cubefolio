// Writes THIRD_PARTY_NOTICES.txt for the installer (wave 11, SEC-02): the name, version, licence and
// licence text of every package whose code ends up in the bundles (the production closure of
// @mas/desktop and of the workspace packages it embeds), and of every library a capture agent jar carries
// (AGENT_BUNDLED, wave U5). Build tools and Electron itself are left out:
// electron-builder already ships Electron's LICENSE and LICENSES.chromium.html. MIT and ISC require the
// copyright notice to travel with the code. The file is produced at build time, never committed.
// Run: node scripts/release/generateNotices.mjs [--out <file>]
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const repository = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
export const DEFAULT_OUT = path.join(repository, 'apps', 'desktop', 'resources', 'licenses', 'THIRD_PARTY_NOTICES.txt')

/** Dependencies of @mas/desktop that are bundled into the application (all are devDependencies there). */
export const SHIPPED = [
  '@fontsource/inter',
  '@fontsource/jetbrains-mono',
  '@mas/contracts',
  '@mas/core',
  'electron-updater',
  'i18next',
  'lucide-react',
  'react',
  'react-dom',
  'react-i18next',
  'zod',
]
/** Dependencies of @mas/desktop that only build or package the application. */
export const BUILD_ONLY = [
  '@tailwindcss/vite',
  '@types/react',
  '@types/react-dom',
  '@vitejs/plugin-react',
  'electron',
  'electron-builder',
  'electron-vite',
  'tailwindcss',
  'vite',
]

/**
 * Third-party libraries copied into capture agent jars (`bundled(...)` in their build scripts, other than
 * our own agents/common), checked against the builds by scripts/test/agentNotices.test.ts. Minecraft 1.0
 * to 1.5.2 have no Gson (it came with 1.6), so their agents carry Gson 2.2.4 (D-23, D-194, D-202). Its
 * jar ships no licence file: the Apache-2.0 text is kept beside this script.
 */
export const AGENT_BUNDLED = [
  {
    coordinates: 'com.google.code.gson:gson:2.2.4',
    license: 'Apache-2.0',
    copyright: 'Copyright (C) 2008 Google Inc.',
    licenseFile: 'Apache-2.0.txt',
    families: ['legacy-1.0-1.2', 'legacy-1.3-1.5'],
    /** Where its classes sit in an agent jar (checked against the built jars by the same test). */
    packages: ['com/google/gson/'],
    minecraft: 'Minecraft 1.0 to 1.5.2',
  },
]

const LICENSE_FILE = /^(licen[sc]e|licen[sc]e[-._].+|copying|notice)(\.(txt|md))?$/i
const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'))

/** The package.json of `name` as seen from `fromDir` (Node resolution through node_modules), or null. */
function resolvePackage(name, fromDir) {
  for (let dir = fromDir; ; dir = path.dirname(dir)) {
    const candidate = path.join(dir, 'node_modules', name)
    if (existsSync(path.join(candidate, 'package.json'))) return realpathSync(candidate)
    if (path.dirname(dir) === dir) return null
  }
}

function licenseName(pkg) {
  if (typeof pkg.license === 'string') return pkg.license
  if (pkg.license && typeof pkg.license.type === 'string') return pkg.license.type
  if (Array.isArray(pkg.licenses)) return pkg.licenses.map((item) => item.type ?? String(item)).join(' OR ')
  return 'UNKNOWN'
}

/** The author a package declares (a string or { name }), or null. */
function authorName(pkg) {
  if (typeof pkg.author === 'string') return pkg.author.replace(/\s*[<(].*$/, '').trim() || null
  if (pkg.author && typeof pkg.author.name === 'string') return pkg.author.name.trim() || null
  return null
}

/**
 * The MIT licence requires its copyright and permission notice in every copy. A package that declares
 * MIT but ships no licence file (lazy-val, a dependency of electron-updater) gets the standard MIT text
 * with the author it declares (audit of wave 11, AUD-C-09).
 */
export function mitText(author) {
  return [
    'MIT License',
    '',
    `Copyright (c) ${author}`,
    '',
    'Permission is hereby granted, free of charge, to any person obtaining a copy',
    'of this software and associated documentation files (the "Software"), to deal',
    'in the Software without restriction, including without limitation the rights',
    'to use, copy, modify, merge, publish, distribute, sublicense, and/or sell',
    'copies of the Software, and to permit persons to whom the Software is',
    'furnished to do so, subject to the following conditions:',
    '',
    'The above copyright notice and this permission notice shall be included in all',
    'copies or substantial portions of the Software.',
    '',
    'THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR',
    'IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,',
    'FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE',
    'AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER',
    'LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,',
    'OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE',
    'SOFTWARE.',
  ].join('\n')
}

/**
 * The shipped packages and the agents' libraries: [{ name, version, license, where?, texts: [{ file, text }] }],
 * sorted by name then version (`where` names the agents that carry a library).
 */
export function collectPackages(root = repository) {
  const desktopDir = path.join(root, 'apps', 'desktop')
  const desktop = readJson(path.join(desktopDir, 'package.json'))
  const declared = Object.keys({ ...desktop.dependencies, ...desktop.devDependencies })
  const unknown = declared.filter((name) => !SHIPPED.includes(name) && !BUILD_ONLY.includes(name))
  if (unknown.length > 0) throw new Error(`Unclassified dependencies of @mas/desktop: ${unknown.join(', ')}`)

  const found = new Map()
  const visit = (name, fromDir, optional) => {
    if (name.startsWith('@types/')) return // type declarations only, no code is shipped
    const dir = resolvePackage(name, fromDir)
    if (dir === null) {
      if (optional) return
      throw new Error(`${name} (needed from ${fromDir}) is not installed; run npm ci`)
    }
    const pkg = readJson(path.join(dir, 'package.json'))
    const key = `${pkg.name}@${pkg.version}`
    if (found.has(key)) return
    found.set(key, { dir, pkg })
    for (const dep of Object.keys(pkg.dependencies ?? {})) visit(dep, dir, false)
    for (const dep of Object.keys(pkg.optionalDependencies ?? {})) visit(dep, dir, true)
  }
  for (const name of SHIPPED) if (declared.includes(name)) visit(name, desktopDir, false)

  const result = []
  for (const { dir, pkg } of found.values()) {
    if (pkg.name.startsWith('@mas/')) continue // our own workspace packages
    const texts = readdirSync(dir)
      .filter((file) => LICENSE_FILE.test(file))
      .sort()
      .map((file) => ({ file, text: readFileSync(path.join(dir, file), 'utf8').replace(/\r\n?/g, '\n').trimEnd() }))
      .filter((item) => item.text.length > 0)
    const license = licenseName(pkg)
    const author = authorName(pkg)
    if (texts.length === 0 && license === 'MIT' && author !== null)
      texts.push({ file: '(standard MIT text, author from package.json)', text: mitText(author) })
    result.push({ name: pkg.name, version: pkg.version, license, texts })
  }
  const licenses = path.join(path.dirname(fileURLToPath(import.meta.url)), 'licenses')
  for (const library of AGENT_BUNDLED) {
    const at = library.coordinates.lastIndexOf(':')
    const licence = readFileSync(path.join(licenses, library.licenseFile), 'utf8').replace(/\r\n?/g, '\n').trimEnd()
    result.push({
      name: library.coordinates.slice(0, at),
      version: library.coordinates.slice(at + 1),
      license: library.license,
      where: `the capture agents of ${library.families.join(', ')} (${library.minecraft})`,
      texts: [{ file: library.licenseFile, text: `${library.copyright}\n\n${licence}` }],
    })
  }
  const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0)
  return result.sort((a, b) => compare(a.name, b.name) || compare(a.version, b.version))
}

/** The text of the notices file: stable order, LF line ends, no date. */
export function renderNotices(packages) {
  const rule = '='.repeat(78)
  const lines = [
    'Cubefolio: third-party notices',
    '',
    'This application contains the open source packages below; those marked "Bundled in" are carried by',
    'capture agents. Fonts and icons also have their own licence files in this folder. Electron and',
    'Chromium licences are shipped beside the executable.',
    `Packages listed: ${packages.length}`,
    '',
  ]
  for (const item of packages) {
    lines.push(rule, `${item.name} ${item.version}`, `License: ${item.license}`)
    if (item.where !== undefined) lines.push(`Bundled in ${item.where}`)
    lines.push(rule, '')
    if (item.texts.length === 0)
      lines.push('(this package ships no licence file; the licence above is the one it declares)', '')
    for (const { file, text } of item.texts) {
      if (item.texts.length > 1) lines.push(`--- ${file} ---`, '')
      lines.push(text, '')
    }
  }
  return lines.join('\n')
}

export function writeNotices(out = DEFAULT_OUT, root = repository) {
  const packages = collectPackages(root)
  mkdirSync(path.dirname(out), { recursive: true })
  writeFileSync(out, renderNotices(packages), 'utf8')
  return packages
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const index = process.argv.indexOf('--out')
  const out = index === -1 ? DEFAULT_OUT : path.resolve(process.argv[index + 1] ?? '')
  const packages = writeNotices(out)
  console.log(`${packages.length} packages written to ${out}`)
}
