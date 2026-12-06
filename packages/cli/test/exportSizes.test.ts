// `mas export run --sizes` (wave U3, D-154): the sizes of a request replace the profile's (one size,
// or one folder per size), the plan and the result carry them, a profile that cannot take them is
// refused. Runs the command on a synthetic collection (exportFixture.ts).
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { ExportPlanSchema, ExportRunSchema } from '@mas/contracts'
import { describe, expect, it } from 'vitest'
import { EXPORTED_AT, exportFixture, type ExportFixture } from './exportFixture.ts'
import { exportCommand, sizesOption } from '../src/commands/export.ts'
import { type CliDependencies, type CommandContext, UsageError } from '../src/commands/shared.ts'

interface Run {
  readonly code: number
  readonly stdout: string
  readonly stderr: string
}

/** Runs `mas export <args>` on the fixture's library, with settings in a fresh temporary folder. */
async function mas(fixture: ExportFixture, args: readonly string[], json = false): Promise<Run> {
  const home = await mkdtemp(path.join(tmpdir(), 'cubefolio-cli-test-'))
  let stdout = ''
  let stderr = ''
  const deps = {
    pathContext: () => ({
      env: { APPDATA: path.join(home, 'config'), LOCALAPPDATA: path.join(home, 'data') },
      platform: process.platform,
      homeDir: home,
      cwd: home,
    }),
    now: () => EXPORTED_AT,
    onInterrupt: () => () => undefined,
  } as unknown as CliDependencies
  const ctx: CommandContext = {
    io: {
      stdout: (text) => {
        stdout += text
      },
      stderr: (text) => {
        stderr += text
      },
    },
    deps,
    json,
  }
  const code = await exportCommand(ctx, ['run', '--library', fixture.root, '--collection', 'sizes-test', ...args])
  return { code, stdout, stderr }
}

describe('--sizes', () => {
  it('reads pixels and source, in the order given, and refuses anything else', () => {
    expect(sizesOption('16, source ,64')).toEqual([16, 'source', 64])
    expect(sizesOption('128')).toEqual([128])
    expect(() => sizesOption('16,big')).toThrow(UsageError)
    expect(() => sizesOption('16,,32')).toThrow(/empty value/)
    expect(() => sizesOption('1,2,3,4,5,6,7,8,9,10')).toThrow(/at most 9/)
  })

  it('plans an export of several sizes: the plan carries the sides', async () => {
    const fixture = await exportFixture(64)
    const out = path.join(fixture.outDir, 'planned')
    const run = await mas(fixture, ['--profile', 'launcher', '--out', out, '--sizes', 'source,16', '--dry-run'], true)
    expect(run.code).toBe(0)
    const plan = ExportPlanSchema.parse(JSON.parse(run.stdout))
    expect(plan.sizes).toEqual([16, 64])
    expect(plan.size).toBe(64)
    expect(plan.profile.sizes).toEqual(['source', 16])
    expect(plan.profile.size).toBe('source')

    const text = await mas(fixture, ['--profile', 'launcher', '--out', out, '--sizes', 'source,16', '--dry-run'])
    expect(text.stdout).toContain('image sizes')
    expect(text.stdout).toContain('16 and 64 px, folders 16px, 64px')
  })

  it('exports one folder per size and says so', async () => {
    const fixture = await exportFixture(64)
    const out = path.join(fixture.outDir, 'several')
    const run = await mas(fixture, ['--profile', 'launcher', '--out', out, '--sizes', '32,16,source'])
    expect(run.stderr).not.toContain('error')
    expect(run.code).toBe(0)
    expect(run.stdout).toContain('(16, 32 and 64 px, ')
    expect(run.stdout).toContain('one folder per size: 16px, 32px, 64px')

    const json = await mas(fixture, ['--profile', 'launcher', '--out', `${out}-json`, '--sizes', '16,64'], true)
    const result = ExportRunSchema.parse(JSON.parse(json.stdout))
    expect(result.manifest.formatVersion).toBe('1.1')
    expect(result.manifest.sizes).toEqual([16, 64])
    expect(result.manifest.contents.sizes?.map((entry) => entry.folder)).toEqual(['16px', '64px'])
  })

  it('with one value, exports one size exactly as without the option', async () => {
    const fixture = await exportFixture(64)
    const run = await mas(
      fixture,
      ['--profile', 'launcher', '--out', path.join(fixture.outDir, 'one'), '--sizes', '32'],
      true,
    )
    expect(run.code).toBe(0)
    const result = ExportRunSchema.parse(JSON.parse(run.stdout))
    expect(result.manifest.formatVersion).toBe('1.0')
    expect(result.manifest.size).toBe(32)
    expect(result.manifest.sizes).toBeUndefined()
    expect(result.manifest.profile.sizes).toBeUndefined()
  })

  it('is refused for a profile of sprite sheets, which keeps one size', async () => {
    const fixture = await exportFixture(64)
    const run = await mas(fixture, [
      '--profile',
      'sprites-64',
      '--out',
      path.join(fixture.outDir, 'sprites'),
      '--sizes',
      '16,64',
    ])
    expect(run.code).toBe(1)
    expect(run.stderr).toContain('[invalid-profile] --sizes does not fit the profile "sprites-64"')
  })
})
