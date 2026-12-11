// Local ESLint plugin: the architecture rules of docs/ARCHITECTURE.md that a linter can enforce.
//   mas/boundaries     which package may import which, the folder graph of packages/core (section 3.2),
//                      @xmcl/* only in packages/core/src/minecraft/minecraftRuntime.ts (D-05), and the
//                      processes of apps/desktop (window, preload, main, engine: wave 07)
//   mas/filename-case  camelCase.ts and PascalCase.tsx (section 2)
//   mas/no-literal-ui-text  no text written in the window's code: every word comes from t() (wave 07)
import { builtinModules } from 'node:module'
import path from 'node:path'
import noLiteralUiText from './masI18nRule.mjs'

/** Packages each workspace package may import (besides itself). Nothing imports @mas/cli or apps/*. */
export const PACKAGE_DEPENDENCIES = {
  contracts: [],
  core: ['contracts'],
  sdk: ['contracts'],
  cli: ['contracts', 'core'],
}

/** UI and desktop modules no package may import: packages run under plain Node. */
export const FORBIDDEN_MODULES = /^(electron|react|react-dom|electron-[\w-]+|@electron\/[\w-]+)(\/.*)?$/

/**
 * Folders of packages/core/src and what each may import, as drawn in docs/ARCHITECTURE.md, section
 * 3.2. Every folder may also import itself, platform/ and @mas/contracts.
 */
export const CORE_FOLDERS = {
  workflows: ['session', 'diff', 'library', 'resources', 'export', 'imaging', 'watch', 'environments'],
  diff: ['library', 'resources', 'imaging'],
  export: ['library', 'imaging'],
  session: ['minecraft', 'imaging'],
  watch: ['minecraft'],
  // Wave U6A (D-210): the resource packs of collection environments, read as resource layers.
  environments: ['resources'],
  library: [],
  resources: [],
  imaging: [],
  minecraft: [],
  platform: [],
}

/** The only file allowed to import @xmcl/* (D-05): everything else goes through MinecraftRuntime. */
export const XMCL_GATEWAY = 'packages/core/src/minecraft/minecraftRuntime.ts'
const XMCL_MODULES = /^@xmcl\//

const toPosix = (file) => file.split(path.sep).join('/')

// ---------------------------------------------------------------------------------------------
// apps/desktop: one zone per process (wave 07, sections 6.2, 6.3 and 7)

/** Folders of apps/desktop/src, each built for one process (shared is bundled in main and window). */
export const DESKTOP_ZONES = ['main', 'preload', 'renderer', 'engine', 'shared']

/** Zones a zone may reach by a relative import (besides itself). */
const DESKTOP_RELATIVE = {
  main: ['shared'],
  preload: [],
  renderer: ['shared'],
  engine: ['shared'],
  shared: [],
}

const ELECTRON_MODULES = /^(electron|electron-[\w-]+|@electron\/[\w-]+)(\/.*)?$/
const REACT_MODULES = /^(react|react-dom)(\/.*)?$/
const NODE_BUILTINS = new Set(builtinModules)
const isNodeBuiltin = (source) =>
  source.startsWith('node:') || NODE_BUILTINS.has(source) || NODE_BUILTINS.has(source.split('/')[0])

/** The only modules the sandboxed preload script may load (it must stay small and without zod). */
const PRELOAD_VALUE_MODULES = new Set(['electron', '@mas/contracts/ipc/channels'])

/**
 * Light parts of core the main process may load: folder locations, safe path joining, and the host
 * allow-list check (D-247: the agents packs are downloaded by the main process, hop by hop).
 */
const MAIN_CORE_IMPORTS = new Set(['@mas/core/paths', '@mas/core/safePath', '@mas/core/hosts'])

/** Where a file of apps/desktop sits: its zone of src/, `test`, or `other` (configuration). */
function locateDesktop(relative) {
  const match = /^apps\/desktop\/(.*)$/.exec(relative)
  if (match === null) return null
  const rest = match[1]
  const src = /^src\/([^/]+)\//.exec(rest)
  if (src === null) return { zone: rest.startsWith('test/') ? 'test' : 'other', testing: false }
  return { zone: src[1], testing: rest.startsWith('src/engine/testing/') }
}

/**
 * Why `source`, imported from `where`, is refused; null when it is allowed. `typeOnly` is true for
 * `import type` and `export type` declarations, which leave nothing in the bundle.
 */
function desktopProblem(where, source, typeOnly, filename, cwd) {
  const { zone, testing } = where
  if (zone === 'test' || zone === 'other' || !DESKTOP_ZONES.includes(zone)) return null
  const inWindow = zone === 'renderer' || zone === 'shared'

  if (source.startsWith('.')) {
    const relative = toPosix(path.relative(cwd, path.resolve(path.dirname(filename), source)))
    const target = locateDesktop(relative)
    if (target === null || !DESKTOP_ZONES.includes(target.zone)) {
      return `relative import "${source}" leaves apps/desktop/src: import a package by its name`
    }
    if (zone === 'engine' && !testing && target.testing) {
      return 'the production engine must not import src/engine/testing/ (fake agent, test entry point only)'
    }
    if (target.zone === zone || DESKTOP_RELATIVE[zone].includes(target.zone)) return null
    if (zone === 'preload' && typeOnly && target.zone === 'shared') return null
    return `src/${zone} must not import src/${target.zone}: each folder is built for its own process`
  }

  if (/^@mas\/(cli|sdk)(\/.*)?$/.test(source)) return 'nothing in apps/desktop imports @mas/cli or @mas/sdk'

  if (zone === 'preload') {
    if (PRELOAD_VALUE_MODULES.has(source)) return null
    if (typeOnly && /^@mas\/contracts(\/.*)?$/.test(source)) return null
    return 'the sandboxed preload script imports only electron and @mas/contracts/ipc/channels (import type for the rest)'
  }
  if (inWindow) {
    if (ELECTRON_MODULES.test(source) || isNodeBuiltin(source)) {
      return 'the window reaches the disk, the network and the system only through window.mas'
    }
    if (/^@mas\/core(\/.*)?$/.test(source))
      return 'the window talks to the engine through the IPC contract, never to @mas/core'
    return null
  }
  if (REACT_MODULES.test(source)) return `src/${zone} runs under Node: React belongs to src/renderer`
  if (/^@mas\/core\/testing(\/.*)?$/.test(source)) {
    return zone === 'engine' && testing
      ? null
      : '@mas/core/testing (fake agent) is only for src/engine/testing/ and the tests'
  }
  if (zone === 'main' && /^@mas\/core(\/.*)?$/.test(source) && !MAIN_CORE_IMPORTS.has(source)) {
    return 'the main process imports only @mas/core/paths, @mas/core/safePath and @mas/core/hosts: @mas/core runs in the engine process'
  }
  return null
}

/** The specifier of an import() or require() argument when it is written out (no expression), else null. */
function writtenSpecifier(node) {
  if (node?.type === 'Literal' && typeof node.value === 'string') return node.value
  if (node?.type === 'TemplateLiteral' && node.expressions.length === 0) return node.quasis[0]?.value.cooked ?? null
  return null
}

const MODULE_BUILTINS = new Set(['module', 'node:module'])
const isCreateRequire = (key) =>
  (key?.type === 'Identifier' && key.name === 'createRequire') ||
  (key?.type === 'Literal' && key.value === 'createRequire')

/**
 * The imports no static declaration shows (audit of wave 11, TEC-01): import() and require() are
 * checked like an import when their specifier is written out and refused when it is computed;
 * createRequire is refused, since the function it returns can be called under any name.
 */
function dynamicVisitors(context, checkSource) {
  const computed = (node, what) => context.report({ node, messageId: 'computed', data: { what } })
  const createRequire = (node) => context.report({ node, messageId: 'createRequire' })
  return {
    ImportExpression(node) {
      const source = writtenSpecifier(node.source)
      if (source === null) computed(node.source, 'import()')
      else checkSource(node.source, source, false)
    },
    CallExpression(node) {
      if (node.callee.type !== 'Identifier' || node.callee.name !== 'require') return
      const [argument] = node.arguments
      const source = writtenSpecifier(argument)
      if (source === null) computed(argument ?? node, 'require()')
      else checkSource(argument, source, false)
    },
    ImportSpecifier(node) {
      if (MODULE_BUILTINS.has(node.parent?.source?.value) && isCreateRequire(node.imported)) createRequire(node)
    },
    MemberExpression(node) {
      if (isCreateRequire(node.property) && (node.computed ? node.property.type === 'Literal' : true)) {
        createRequire(node.property)
      }
    },
    Property(node) {
      if (node.parent?.type === 'ObjectPattern' && isCreateRequire(node.key)) createRequire(node.key)
    },
  }
}

/** Where a file sits: its package, and for packages/core/src its folder ('' for the src root). */
function locate(file, cwd) {
  const relative = toPosix(path.relative(cwd, file))
  const match = /^packages\/([^/]+)\/(.*)$/.exec(relative)
  if (match === null) return null
  const [, pkg, rest] = match
  const core = pkg === 'core' ? /^src\/(?:([^/]+)\/)?[^/]+$|^src\/([^/]+)\//.exec(rest) : null
  const folder = core === null ? null : (core[1] ?? core[2] ?? '')
  return { pkg, folder, relative }
}

const boundaries = {
  meta: {
    type: 'problem',
    docs: { description: 'Enforce the package and folder boundaries of docs/ARCHITECTURE.md' },
    schema: [],
    messages: {
      forbiddenModule: '{{pkg}} must not import "{{source}}": packages run under Node, without Electron or React.',
      forbiddenPackage: '@mas/{{pkg}} must not import "{{source}}" (allowed: {{allowed}}).',
      crossPackage: 'Relative import "{{source}}" leaves packages/{{pkg}}: import the package by its name.',
      undeclaredFolder:
        'packages/core/src/{{folder}}/ is not a folder of docs/ARCHITECTURE.md, section 3.2: declare it there and in scripts/eslint/mas-plugin.mjs.',
      forbiddenFolder:
        'core/{{from}} must not import core/{{to}} (allowed: {{allowed}}; docs/ARCHITECTURE.md, section 3.2).',
      barrel:
        'core/{{from}} must not import the src root or an entry point of @mas/core ("{{source}}"): it would bypass the folder boundaries.',
      xmcl: '"{{source}}" may only be imported by {{gateway}} (D-05): go through the MinecraftRuntime interface.',
      desktop: 'Import "{{source}}" refused: {{reason}} (wave 07).',
      computed:
        '{{what}} of a computed specifier cannot be checked by mas/boundaries: write the module as a string literal.',
      createRequire:
        'createRequire is refused: mas/boundaries cannot follow the function it returns. Use import, or import() of a string literal.',
    },
  },
  create(context) {
    const filename = context.physicalFilename ?? context.filename
    const where = locate(filename, context.cwd)
    const isGateway = toPosix(path.relative(context.cwd, filename)) === XMCL_GATEWAY

    /** @xmcl/* is refused everywhere (packages and apps) except in the gateway file. */
    function xmclRefused(node, source) {
      if (typeof source !== 'string' || !XMCL_MODULES.test(source) || isGateway) return false
      context.report({ node, messageId: 'xmcl', data: { source, gateway: XMCL_GATEWAY } })
      return true
    }

    if (where === null) {
      const desktop = locateDesktop(toPosix(path.relative(context.cwd, filename)))
      const checkOther = (node, source, typeOnly) => {
        if (typeof source !== 'string' || xmclRefused(node, source) || desktop === null) return
        const reason = desktopProblem(desktop, source, typeOnly, filename, context.cwd)
        if (reason !== null) context.report({ node, messageId: 'desktop', data: { source, reason } })
      }
      return {
        ImportDeclaration(node) {
          checkOther(node.source, node.source.value, node.importKind === 'type')
        },
        ExportNamedDeclaration(node) {
          if (node.source) checkOther(node.source, node.source.value, node.exportKind === 'type')
        },
        ExportAllDeclaration(node) {
          checkOther(node.source, node.source.value, node.exportKind === 'type')
        },
        ...dynamicVisitors(context, checkOther),
        TSImportType(node) {
          const literal = node.argument?.literal ?? node.argument
          if (literal?.type === 'Literal') checkOther(literal, literal.value, true)
        },
        TSExternalModuleReference(node) {
          if (node.expression.type === 'Literal') checkOther(node.expression, node.expression.value, false)
        },
      }
    }
    const { pkg, folder } = where
    const known = Object.hasOwn(PACKAGE_DEPENDENCIES, pkg)

    function check(node, source) {
      if (typeof source !== 'string') return
      if (xmclRefused(node, source)) return
      if (FORBIDDEN_MODULES.test(source)) {
        context.report({ node, messageId: 'forbiddenModule', data: { pkg: `packages/${pkg}`, source } })
        return
      }
      const scoped = /^@mas\/([^/]+)/.exec(source)
      if (scoped !== null) {
        // packages/core/src reaching itself through @mas/core or one of its entry points (testing,
        // paths, cache…) would bypass the folder graph: refused like an import of the src root.
        if (pkg === 'core' && scoped[1] === 'core' && folder !== null) {
          context.report({ node, messageId: 'barrel', data: { from: folder === '' ? 'src' : folder, source } })
          return
        }
        const allowed = known ? PACKAGE_DEPENDENCIES[pkg] : []
        if (scoped[1] !== pkg && !allowed.includes(scoped[1])) {
          const list = allowed.length ? allowed.map((name) => `@mas/${name}`).join(', ') : 'none'
          context.report({ node, messageId: 'forbiddenPackage', data: { pkg, source, allowed: list } })
        }
        return
      }
      if (!source.startsWith('.')) return
      const target = locate(path.resolve(path.dirname(filename), source), context.cwd)
      if (target === null || target.pkg !== pkg) {
        context.report({ node, messageId: 'crossPackage', data: { source, pkg } })
        return
      }
      if (folder === null || folder === '' || target.folder === null || target.folder === folder) return
      if (target.folder === '') {
        context.report({ node, messageId: 'barrel', data: { from: folder, source } })
        return
      }
      const allowed = [...(CORE_FOLDERS[folder] ?? []), 'platform']
      if (Object.hasOwn(CORE_FOLDERS, target.folder) && allowed.includes(target.folder)) return
      context.report({
        node,
        messageId: 'forbiddenFolder',
        data: { from: folder, to: target.folder, allowed: allowed.join(', ') },
      })
    }

    const fromSource = (node) => check(node.source, node.source?.value)
    return {
      Program(node) {
        if (folder !== null && folder !== '' && !Object.hasOwn(CORE_FOLDERS, folder)) {
          context.report({ node, messageId: 'undeclaredFolder', data: { folder } })
        }
      },
      ImportDeclaration: fromSource,
      ExportNamedDeclaration: fromSource,
      ExportAllDeclaration: fromSource,
      ...dynamicVisitors(context, (node, source) => check(node, source)),
      TSImportType(node) {
        const literal = node.argument?.literal ?? node.argument
        if (literal?.type === 'Literal') check(literal, literal.value)
      },
      TSExternalModuleReference(node) {
        if (node.expression.type === 'Literal') check(node.expression, node.expression.value)
      },
    }
  },
}

const CAMEL_TS = /^[a-z][a-zA-Z0-9]*(\.[a-z][a-zA-Z0-9]*)*\.ts$/
const PASCAL_TSX = /^[A-Z][a-zA-Z0-9]*(\.[a-z][a-zA-Z0-9]*)*\.tsx$/

const filenameCase = {
  meta: {
    type: 'suggestion',
    docs: { description: 'camelCase.ts files and PascalCase.tsx components' },
    schema: [],
    messages: {
      ts: 'File name "{{name}}" must be camelCase (for example atomicWrite.ts, agentProtocol.ts).',
      tsx: 'Component file name "{{name}}" must be PascalCase (for example CollectionCard.tsx).',
    },
  },
  create(context) {
    const name = path.basename(context.physicalFilename ?? context.filename)
    return {
      Program(node) {
        if (name.endsWith('.tsx') && !PASCAL_TSX.test(name)) context.report({ node, messageId: 'tsx', data: { name } })
        else if (name.endsWith('.ts') && !name.endsWith('.d.ts') && !CAMEL_TS.test(name)) {
          context.report({ node, messageId: 'ts', data: { name } })
        }
      },
    }
  },
}

export default {
  meta: { name: 'eslint-plugin-mas', version: '0.0.1' },
  rules: { boundaries, 'filename-case': filenameCase, 'no-literal-ui-text': noLiteralUiText },
}
