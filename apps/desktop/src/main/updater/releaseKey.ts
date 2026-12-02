// The public keys that vouch for the updates (wave 10, section 6.3). The private key is never in
// the repository. releaseKeys.json lists the keys of the releases (empty until the owner generates
// the pair); a local update test build carries its own test keys, used alone. The file is read by
// readReleaseKeysFile() of @mas/contracts, the same reading as the release scripts' (D-108).
import { readReleaseKeysFile } from '@mas/contracts'
import type { UpdateTestConfig } from './channels.ts'
import releaseKeysFile from './releaseKeys.json' with { type: 'json' }
import { keyIdOf } from './updateSignature.ts'

export interface TrustedKeys {
  readonly source: 'release' | 'test'
  /** Raw base64 public keys; empty when the build can verify nothing. */
  readonly keys: readonly string[]
}

/** The release keys; a file with any defect gives none (and is logged), as it stops the release scripts. */
export function releaseKeys(
  file: unknown = releaseKeysFile,
  log?: (message: string, detail?: unknown) => void,
): readonly string[] {
  const reading = readReleaseKeysFile(file, keyIdOf)
  if (!reading.ok) {
    log?.(`${reading.reason}: no release key`)
    return []
  }
  return reading.keys.map((entry) => entry.publicKey)
}

export function trustedKeys(test: UpdateTestConfig | null, release: readonly string[] = releaseKeys()): TrustedKeys {
  return test === null ? { source: 'release', keys: release } : { source: 'test', keys: test.publicKeys }
}
