// The repository check of wave U2: apps/desktop/electron-builder.yml must agree with product.ts
// (scripts/check-product.mjs). Good file, each mismatch, and the shapes the strict reader refuses.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { PRODUCT } from '../../apps/desktop/src/shared/product.ts'
import { BUILDER_CONFIG, mirrorProblems, productProblems, readBuilderConfig } from '../check-product.mjs'

const product = {
  name: 'Cubefolio',
  appUserModelId: 'io.github.kyoonit.cubefolio',
  artifactName: 'Cubefolio',
  releases: { owner: 'Kyoonit', repo: 'cubefolio' },
  updateMirror: '',
}

const GOOD = `# a comment
appId: io.github.kyoonit.cubefolio
productName: Cubefolio
artifactName: Cubefolio-Setup-\${version}.\${ext}
directories:
  output: dist
nsis:
  oneClick: false
publish:
  - provider: github
    owner: Kyoonit
    repo: cubefolio
    releaseType: release
# trailing comment
electronFuses:
  runAsNode: false
`

const swap = (from: string, to: string): string => {
  expect(GOOD).toContain(from)
  return GOOD.replace(from, to)
}

describe('productProblems', () => {
  it('accepts a file that agrees, with quoted values and CRLF line endings too', () => {
    expect(productProblems(GOOD, product)).toEqual([])
    const quoted = swap('appId: io.github.kyoonit.cubefolio', `appId: 'io.github.kyoonit.cubefolio'`).replace(
      'productName: Cubefolio',
      'productName: "Cubefolio" # shown in Windows',
    )
    expect(productProblems(quoted, product)).toEqual([])
    expect(productProblems(GOOD.replaceAll('\n', '\r\n'), product)).toEqual([])
  })

  it('names each value that disagrees', () => {
    expect(productProblems(swap('appId: io.github.kyoonit.cubefolio', 'appId: io.github.other.app'), product)).toEqual([
      'electron-builder.yml: appId is "io.github.other.app", product.ts gives "io.github.kyoonit.cubefolio"',
    ])
    expect(productProblems(swap('productName: Cubefolio', 'productName: Cubefolio Studio'), product)).toEqual([
      'electron-builder.yml: productName is "Cubefolio Studio", product.ts gives "Cubefolio"',
    ])
    expect(
      productProblems(
        swap('artifactName: Cubefolio-Setup-${version}.${ext}', 'artifactName: Cubefolio-${version}.${ext}'),
        product,
      ),
    ).toEqual([
      'electron-builder.yml: artifactName is "Cubefolio-${version}.${ext}", product.ts gives "Cubefolio-Setup-${version}.${ext}"',
    ])
    expect(productProblems(swap('    owner: Kyoonit', '    owner: someone'), product)).toEqual([
      'electron-builder.yml: publish repository is someone/cubefolio, product.ts gives Kyoonit/cubefolio',
    ])
    expect(productProblems(swap('    repo: cubefolio', '    repo: cubefolio-releases'), product)).toEqual([
      'electron-builder.yml: publish repository is Kyoonit/cubefolio-releases, product.ts gives Kyoonit/cubefolio',
    ])
    expect(productProblems(swap('provider: github', 'provider: generic'), product)).toEqual([
      'electron-builder.yml: publish provider is "generic", expected "github"',
    ])
  })

  it('wants every checked key and exactly one publish entry', () => {
    expect(productProblems(swap('productName: Cubefolio\n', ''), product)).toEqual([
      'electron-builder.yml has no top-level "productName" (expected "Cubefolio")',
    ])
    const noPublish = GOOD.replace(/publish:\n(?: {2}.*\n)+/, '')
    expect(productProblems(noPublish, product)).toEqual([
      'electron-builder.yml has no "publish" (expected one github entry Kyoonit/cubefolio)',
    ])
    const two = swap(
      '    releaseType: release\n',
      '    releaseType: release\n  - provider: github\n    owner: Kyoonit\n    repo: cubefolio\n',
    )
    expect(productProblems(two, product)).toEqual([
      'electron-builder.yml: "publish" has 2 entries, exactly one is expected',
    ])
    expect(productProblems(swap('    releaseType: release', '    token: abc'), product)).toEqual([
      'electron-builder.yml: publish key "token" is not checked here (allowed: provider, owner, repo, releaseType)',
    ])
  })

  it('refuses the shapes it does not understand instead of guessing', () => {
    const refused = (text: string, part: string): void => {
      const problems = productProblems(text, product)
      expect(problems).toHaveLength(1)
      expect(problems[0]).toContain(part)
    }
    refused(
      swap('publish:\n  - provider: github', 'publish: [github]\nx:\n  - provider: github'),
      'must be a block list',
    )
    refused(swap('productName: Cubefolio', 'productName: &name Cubefolio'), 'not a plain value')
    refused(swap('productName: Cubefolio', 'productName: *name'), 'not a plain value')
    refused(swap('productName: Cubefolio', 'productName: !!str Cubefolio'), 'not a plain value')
    refused(swap('productName: Cubefolio', 'productName: |\n  Cubefolio'), 'not a plain value')
    refused(swap('productName: Cubefolio', 'productName: "Cube\\u0066olio"'), 'no escapes')
    refused(swap('productName: Cubefolio', 'productName:'), 'not a plain value')
    refused(`${GOOD}productName: Other\n`, '"productName" is written twice')
    refused(swap('directories:', '"directories":'), 'not a top-level "key: value" line')
    refused(swap('directories:', '<<: *base\ndirectories:'), 'not a top-level "key: value" line')
    refused(`---\n${GOOD}`, 'document marker')
    refused(swap('  output: dist', '\toutput: dist'), 'a tab in the indentation')
    refused(swap('    owner: Kyoonit', '      owner: Kyoonit'), 'uneven indentation')
    refused(swap('    owner: Kyoonit', '    owner:\n      name: Kyoonit'), 'has no one-line value')
    refused(swap('    repo: cubefolio', '    repo: cubefolio\n    repo: other'), 'written twice in a publish entry')
    refused(swap('publish:\n  - provider: github', 'publish:\n  provider: github'), 'is not a "- key: value"')
    // A platform or target section may not override the top-level publish (it would win in
    // app-update.yml without being checked).
    refused(swap('  output: dist', '  output: dist\n  publish:\n    - provider: generic'), 'at the top level only')
    refused(swap('  output: dist', '  output: dist\n  - publish: null'), 'at the top level only')
  })
})

describe('mirrorProblems', () => {
  it('accepts no mirror or a plain https folder address', () => {
    expect(mirrorProblems('')).toEqual([])
    expect(mirrorProblems('https://mirror.example.org/cubefolio/')).toEqual([])
  })

  it('refuses anything else, with the reason', () => {
    expect(mirrorProblems('http://mirror.example.org/')).toEqual(['PRODUCT.updateMirror must use https, not http:'])
    expect(mirrorProblems('https://mirror.example.org/feed')).toEqual(['PRODUCT.updateMirror must end with "/"'])
    expect(mirrorProblems('https://user:secret@mirror.example.org/')).toEqual([
      'PRODUCT.updateMirror must not hold credentials',
    ])
    expect(mirrorProblems('https://mirror.example.org/?token=1')).toContain(
      'PRODUCT.updateMirror must not hold a query',
    )
    expect(mirrorProblems('https://mirror.example.org/#top')).toContain('PRODUCT.updateMirror must not hold a fragment')
    expect(mirrorProblems('mirror.example.org/')).toEqual([
      'PRODUCT.updateMirror "mirror.example.org/" is not an address',
    ])
  })

  it('is part of productProblems', () => {
    expect(productProblems(GOOD, { ...product, updateMirror: 'http://x/' })).toEqual([
      'PRODUCT.updateMirror must use https, not http:',
    ])
  })
})

describe('the repository', () => {
  it('has an electron-builder.yml that agrees with product.ts', () => {
    const text = readFileSync(join(import.meta.dirname, '..', '..', BUILDER_CONFIG), 'utf8')
    expect(productProblems(text, PRODUCT)).toEqual([])
    expect(readBuilderConfig(text).publish).toEqual([
      { provider: 'github', owner: PRODUCT.releases.owner, repo: PRODUCT.releases.repo, releaseType: 'release' },
    ])
  })
})
