// dialog.chooseMods (wave U6B, D-220): the main process only names mod jars through the system picker
// (several .jar files at once); the engine checks each one as untrusted input. More jars than one import
// takes are refused whole, never cut.
import { MAX_MOD_IMPORT_FILES } from '@mas/contracts'
import { IpcCallError } from '@mas/contracts/ipc'
import { describe, expect, it } from 'vitest'
import { createMainHandlers, type MainCommandDeps, modsDialogOptions } from '../../src/main/commands/mainCommands.ts'
import { NATIVE_STRINGS } from '../../src/main/nativeDialogs.ts'

function handlers(answer: readonly string[]) {
  let asked = 0
  const deps = {
    chooseModJars: () => {
      asked += 1
      return Promise.resolve(answer)
    },
  } as unknown as MainCommandDeps
  return { main: createMainHandlers(deps), asked: () => asked }
}

describe('dialog.chooseMods', () => {
  it('opens the picker and gives the jars chosen, or none when it is cancelled', async () => {
    const h = handlers(['D:\\Mods\\ruby.jar', 'D:\\Mods\\pipes.jar'])
    expect(await h.main['dialog.chooseMods']({})).toEqual({ paths: ['D:\\Mods\\ruby.jar', 'D:\\Mods\\pipes.jar'] })
    expect(h.asked()).toBe(1)
    expect(await handlers([]).main['dialog.chooseMods']({})).toEqual({ paths: [] })
  })

  it('refuses more jars than one import takes, with a code the window says', async () => {
    const many = Array.from({ length: MAX_MOD_IMPORT_FILES + 1 }, (_, index) => `D:\\m${String(index)}.jar`)
    const { main } = handlers(many)
    const refused = await Promise.resolve()
      .then(() => main['dialog.chooseMods']({}))
      .then(
        () => null,
        (error: unknown) => error,
      )
    expect(refused).toBeInstanceOf(IpcCallError)
    expect((refused as IpcCallError).code).toBe('too-many-files')
  })

  it('picks several files at once, filtered on .jar, and never a folder', () => {
    const options = modsDialogOptions()
    expect(options.properties).toEqual(['openFile', 'multiSelections'])
    // Wave U6C: loader-neutral, Fabric and NeoForge jars alike.
    expect(options.filters).toEqual([{ name: 'Mods', extensions: ['jar'] }])
  })

  it('takes its texts from the main process’s native strings, as the other pickers (U6B review)', () => {
    const options = modsDialogOptions()
    expect(options.title).toBe(NATIVE_STRINGS.chooseMods)
    expect(options.filters?.[0]?.name).toBe(NATIVE_STRINGS.modFilter)
  })
})
