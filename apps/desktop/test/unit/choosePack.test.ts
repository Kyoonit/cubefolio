// dialog.choosePack (wave U6A, D-210): the main process only names a pack through the system picker
// (a .zip file or a folder); the engine checks it as untrusted input.
import { describe, expect, it } from 'vitest'
import { createMainHandlers, type MainCommandDeps, type PickerPurpose } from '../../src/main/commands/mainCommands.ts'
import { folderDialogOptions } from '../../src/main/nativeDialogs.ts'

function handlers(answer: string | null) {
  const asked: PickerPurpose[] = []
  const deps = {
    chooseFolder: (purpose: PickerPurpose) => {
      asked.push(purpose)
      return Promise.resolve(answer)
    },
  } as unknown as MainCommandDeps
  return { main: createMainHandlers(deps), asked }
}

describe('dialog.choosePack', () => {
  it('opens the picker for a ZIP or for a folder, and gives its answer', async () => {
    const h = handlers('D:\\Packs\\Crisp.zip')
    expect(await h.main['dialog.choosePack']({ origin: 'zip' })).toEqual({ path: 'D:\\Packs\\Crisp.zip' })
    await h.main['dialog.choosePack']({ origin: 'folder' })
    expect(h.asked).toEqual(['pack-zip', 'pack-folder'])
    expect(await handlers(null).main['dialog.choosePack']({ origin: 'zip' })).toEqual({ path: null })
  })

  it('picks one .zip file for a ZIP, and a folder it never creates for a folder', () => {
    const zip = folderDialogOptions('pack-zip')
    expect(zip.properties).toEqual(['openFile'])
    expect(zip.filters).toEqual([{ name: 'Resource pack', extensions: ['zip'] }])
    expect(folderDialogOptions('pack-folder').properties).toEqual(['openDirectory'])
    expect(folderDialogOptions('export').properties).toEqual(['openDirectory', 'createDirectory'])
  })
})
