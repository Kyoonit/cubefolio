// A data folder for the instance tests: a client jar per version in the store (with or without its
// version.json), an agent jar, and resource packs kept as environments/ keeps them. Every file is
// made here: no game file (I-4).
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createZipWriter } from '../../src/platform/zipWriter.ts'
import type { InstanceResourcePack } from '../../src/minecraft/types.ts'

export const AGENT = 'mas-agent-test-0.1.0+test.jar'
export const ENV_ID = 'env-0123456789ab'

export interface InstanceFixture {
  readonly dataDir: string
  readonly agentJar: string
  /** Keeps a pack of this content under <data>/environments/packs/<sha256>.zip. */
  pack(content: string, acceptIncompatible?: boolean): Promise<InstanceResourcePack>
}

const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')

/** `versions`: version → data version of its version.json, or null for a jar without one (before 1.14). */
export async function instanceFixture(versions: Readonly<Record<string, number | null>>): Promise<InstanceFixture> {
  const dataDir = await mkdtemp(path.join(tmpdir(), 'cubefolio-instances-test-'))
  for (const [version, dataVersion] of Object.entries(versions)) {
    const folder = path.join(dataDir, 'minecraft', 'versions', version)
    await mkdir(folder, { recursive: true })
    const jar = await createZipWriter(path.join(folder, `${version}.jar`))
    if (dataVersion === null) await jar.add('net/minecraft/client/Main.class', new Uint8Array([0xca, 0xfe]))
    else await jar.add('version.json', new TextEncoder().encode(JSON.stringify({ world_version: dataVersion })))
    await jar.close()
  }
  const agentJar = path.join(dataDir, 'agents', AGENT)
  await mkdir(path.dirname(agentJar), { recursive: true })
  await writeFile(agentJar, 'agent jar')
  const packsDir = path.join(dataDir, 'environments', 'packs')
  await mkdir(packsDir, { recursive: true })
  return {
    dataDir,
    agentJar,
    async pack(content, acceptIncompatible = false) {
      const bytes = new TextEncoder().encode(content)
      const hash = sha256(bytes)
      const file = path.join(packsDir, `${hash}.zip`)
      await writeFile(file, bytes)
      return { path: file, sha256: hash, acceptIncompatible }
    },
  }
}

/** The name of a pack's copy in game/resourcepacks/. */
export const copyName = (pack: InstanceResourcePack) => `cubefolio-${pack.sha256.slice(0, 16)}.zip`
