// D-247: the checks an agents pack passes before it is offered, installed or used, and the plan of
// what it changes.
import { describe, expect, it } from 'vitest'
import { AGENTS_PACK_LIMITS } from '@mas/contracts'
import { checkPack } from '../../../src/main/agentPacks/packCheck.ts'
import { planPack } from '../../../src/main/agentPacks/packPlan.ts'
import { BUNDLED_AT, PACK_AT, agent, bytesOf, changedAgent, createSigner, manifestOf, rulesFor } from './harness.ts'

const signer = createSigner()
const rules = rulesFor([signer.publicKey])
const pack = manifestOf(PACK_AT, [agent('26.3'), agent('26.4'), agent('1.21.11', { loader: 'neoforge' })])

describe('checkPack', () => {
  it('accepts a newer pack signed for this product and version by an accepted key', () => {
    const bytes = bytesOf(pack)
    const check = checkPack(bytes, signer.sign(bytes), rules)
    expect(check.ok).toBe(true)
    if (check.ok) expect(check.manifest.agents).toHaveLength(3)
  })

  it('refuses a signature made by an unknown key, or for other bytes, another version or another product', () => {
    const bytes = bytesOf(pack)
    const other = createSigner()
    expect(checkPack(bytes, other.sign(bytes), rules)).toMatchObject({ ok: false, error: { code: 'signature' } })
    const altered = Buffer.from(bytes.toString('utf8').replace('26.4', '26.5'), 'utf8')
    expect(checkPack(altered, signer.sign(bytes), rules)).toMatchObject({ ok: false, error: { code: 'signature' } })
    expect(checkPack(bytes, signer.sign(bytes, { version: '1.0.0-beta.4' }), rules)).toMatchObject({
      ok: false,
      error: { code: 'signature' },
    })
    expect(checkPack(bytes, signer.sign(bytes, { product: 'another.product' }), rules)).toMatchObject({
      ok: false,
      error: { code: 'signature' },
    })
    // The generatedAt repeated in the .sig is not trusted: the one of agents.json is signed.
    expect(checkPack(bytes, signer.sign(bytes, { generatedAt: BUNDLED_AT }), rules)).toMatchObject({
      ok: false,
      error: { code: 'signature' },
    })
    expect(checkPack(bytes, 'not json', rules)).toMatchObject({ ok: false, error: { code: 'signature' } })
  })

  it('refuses a pack that is not newer than the bundled agents', () => {
    for (const at of [BUNDLED_AT, '2026-12-01T00:00:00.000Z']) {
      const bytes = bytesOf(manifestOf(at, [agent('26.4')]))
      expect(checkPack(bytes, signer.sign(bytes), rules)).toMatchObject({ ok: false, error: { code: 'older' } })
    }
  })

  it('refuses an agent that speaks no protocol of this application', () => {
    const bytes = bytesOf(manifestOf(PACK_AT, [agent('26.3'), agent('26.4', { protocol: [2] })]))
    expect(checkPack(bytes, signer.sign(bytes), rules)).toMatchObject({ ok: false, error: { code: 'protocol' } })
  })

  it('refuses an inconsistent or oversized manifest', () => {
    const twice = bytesOf(manifestOf(PACK_AT, [agent('26.4'), agent('26.4', { file: 'other.jar' })]))
    expect(checkPack(twice, signer.sign(twice), rules)).toMatchObject({ ok: false, error: { code: 'manifest' } })
    const invalid = Buffer.from('{"schema":1,"generatedAt":"x","agents":[]}', 'utf8')
    expect(checkPack(invalid, signer.sign(bytesOf(pack)), rules)).toMatchObject({
      ok: false,
      error: { code: 'manifest' },
    })
    const large = Buffer.alloc(AGENTS_PACK_LIMITS.manifestBytes + 1, 32)
    expect(checkPack(large, '', rules)).toMatchObject({ ok: false, error: { code: 'manifest' } })
    const big = agent('26.4')
    const huge = bytesOf(manifestOf(PACK_AT, [{ ...big, jar: { ...big.jar, size: AGENTS_PACK_LIMITS.jarBytes + 1 } }]))
    expect(checkPack(huge, signer.sign(huge), rules)).toMatchObject({ ok: false, error: { code: 'manifest' } })
  })

  it('accepts the same version for the Fabric and the NeoForge slot', () => {
    const bytes = bytesOf(manifestOf(PACK_AT, [agent('1.21.11'), agent('1.21.11', { loader: 'neoforge' })]))
    expect(checkPack(bytes, signer.sign(bytes), rules).ok).toBe(true)
  })
})

describe('planPack', () => {
  const bundled = manifestOf(BUNDLED_AT, [agent('26.2'), agent('26.3'), agent('1.21.11', { loader: 'neoforge' })])

  it('copies the jars identical to bundled ones and downloads the others', () => {
    const next = manifestOf(PACK_AT, [agent('26.3'), agent('26.4'), changedAgent('1.21.11', '-b', 'neoforge')])
    const plan = planPack(next, bundled, bundled)
    expect(plan.jars.map((jar) => [jar.file, jar.from])).toEqual([
      [agent('26.3').jar.file, 'bundle'],
      [agent('26.4').jar.file, 'release'],
      [agent('1.21.11', { loader: 'neoforge' }).jar.file, 'release'],
    ])
    expect(plan.offer.addedVersions).toEqual(['26.4'])
    expect(plan.offer.removedVersions).toEqual(['26.2'])
    expect(plan.offer.changed).toEqual([
      expect.objectContaining({ gameVersion: '1.21.11', loader: 'neoforge', renderRevisionChanged: false }),
    ])
    expect(plan.offer.download.files).toBe(2)
    expect(plan.offer.versions).toBe(3)
  })
})
