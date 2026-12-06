// The few native dialogs of the main process (audit of wave 07, #4): shown when the page cannot
// speak for itself (crashed, hung, not loaded). The window's texts live in its i18n files; these
// live here, in English, the only language of the application (D-134).
import type { MessageBoxOptions, OpenDialogOptions } from 'electron'
import { PRODUCT } from '../shared/product.ts'
import type { PickerPurpose } from './commands/mainCommands.ts'

interface DialogText<Buttons extends string> {
  readonly message: string
  readonly detail: string
  readonly buttons: Readonly<Record<Buttons, string>>
}

export interface NativeStrings {
  readonly crashed: DialogText<'reload' | 'quit'>
  readonly unresponsive: DialogText<'wait' | 'reload'>
  /** `{description}` and `{code}`: Chromium's error. */
  readonly loadFailed: DialogText<'retry' | 'quit'>
  /** `{count}` operations; `message` for one, `messageOther` for several. */
  readonly closeRunning: DialogText<'keepRunning' | 'stopAndClose'> & { readonly messageOther: string }
  /** Titles of the system picker, by what the folder (or the pack, wave U6A) is for (wave 09). */
  readonly chooseFolder: Readonly<Record<PickerPurpose, string>>
  /** Name of the filter of the pack picker (.zip). */
  readonly packFilter: string
  /** Title of the picker of mod jars (wave U6B, D-220); loader-neutral since U6C (Fabric or NeoForge jars). */
  readonly chooseMods: string
  /** Name of the filter of the mod picker (.jar). */
  readonly modFilter: string
}

export const NATIVE_STRINGS: NativeStrings = {
  crashed: {
    message: 'The window stopped working.',
    detail:
      'Its page stopped again soon after it was reloaded. Operations keep running in the engine and your collections are not affected. Quitting stops the operations cleanly.',
    buttons: { reload: 'Reload the window', quit: 'Quit' },
  },
  unresponsive: {
    message: 'The window is not responding.',
    detail: 'You can wait for it, or reload it. Reloading does not stop the operations that run in the engine.',
    buttons: { wait: 'Wait', reload: 'Reload the window' },
  },
  loadFailed: {
    message: 'The window could not be loaded.',
    detail: '{description} (code {code}). Try again; if it fails again, quit and start the application again.',
    buttons: { retry: 'Try again', quit: 'Quit' },
  },
  closeRunning: {
    message: '{count} operation is running.',
    messageOther: '{count} operations are running.',
    detail:
      'Closing now stops them cleanly, then closes the window. Your collections stay as they were before these operations.',
    buttons: { keepRunning: 'Keep running', stopAndClose: 'Stop and close' },
  },
  chooseFolder: {
    library: 'Choose the folder of the library',
    export: 'Choose where to export',
    'pack-zip': 'Choose a resource pack (.zip)',
    'pack-folder': 'Choose the folder of a resource pack',
  },
  packFilter: 'Resource pack',
  chooseMods: 'Choose mods (.jar)',
  modFilter: 'Mods',
}

/** The options of the system picker: a title, new folders allowed; a pack ZIP is one .zip file (wave U6A). */
export function folderDialogOptions(purpose: PickerPurpose): OpenDialogOptions {
  if (purpose === 'pack-zip') {
    return {
      title: NATIVE_STRINGS.chooseFolder[purpose],
      properties: ['openFile'],
      filters: [{ name: NATIVE_STRINGS.packFilter, extensions: ['zip'] }],
    }
  }
  // A pack folder is read, never written: no "New folder".
  if (purpose === 'pack-folder') return { title: NATIVE_STRINGS.chooseFolder[purpose], properties: ['openDirectory'] }
  return {
    title: NATIVE_STRINGS.chooseFolder[purpose],
    // The picker of Windows always offers "New folder"; `createDirectory` does the same on macOS.
    properties: ['openDirectory', 'createDirectory'],
  }
}

/** Each dialog: its buttons in order (the answer of each), the safe answer of Escape, its icon. */
const DIALOGS = {
  crashed: { buttons: ['reload', 'quit'], cancel: 'reload', type: 'error' },
  unresponsive: { buttons: ['wait', 'reload'], cancel: 'wait', type: 'warning' },
  // Escape on a page that never loaded quits, rather than leave a hidden window behind.
  loadFailed: { buttons: ['retry', 'quit'], cancel: 'quit', type: 'error' },
  closeRunning: { buttons: ['keep-running', 'stop-and-close'], cancel: 'keep-running', type: 'question' },
} as const

export type NativeDialogKind = keyof typeof DIALOGS
export const NATIVE_DIALOG_KINDS = Object.keys(DIALOGS) as NativeDialogKind[]

export type NativeDialogAnswer<K extends NativeDialogKind> = (typeof DIALOGS)[K]['buttons'][number]

export interface NativeDialogValues {
  readonly count?: number
  readonly code?: number
  readonly description?: string
}

/** The keys of NATIVE_STRINGS behind each answer. */
const BUTTON_KEYS: Readonly<Record<string, string>> = {
  'keep-running': 'keepRunning',
  'stop-and-close': 'stopAndClose',
}

function fill(template: string, values: Readonly<Record<string, string>>): string {
  return template.replace(/\{(\w+)\}/g, (whole, name: string) => values[name] ?? whole)
}

/** The options of `dialog.showMessageBox` for a dialog, with its values filled in. */
export function nativeDialogOptions(kind: NativeDialogKind, values: NativeDialogValues = {}): MessageBoxOptions {
  const spec = DIALOGS[kind]
  const text = NATIVE_STRINGS[kind]
  const count = values.count ?? 0
  const filled = {
    count: new Intl.NumberFormat('en').format(count),
    code: String(values.code ?? ''),
    description: values.description ?? '',
  }
  // The singular is for 1 only.
  const several = count !== 1
  const message = 'messageOther' in text && several ? text.messageOther : text.message
  const buttons = text.buttons as Readonly<Record<string, string>>
  return {
    type: spec.type,
    title: PRODUCT.name,
    message: fill(message, filled),
    detail: fill(text.detail, filled),
    buttons: spec.buttons.map((answer) => buttons[BUTTON_KEYS[answer] ?? answer] ?? answer),
    defaultId: 0,
    cancelId: (spec.buttons as readonly string[]).indexOf(spec.cancel),
    noLink: true,
  }
}

/** The answer behind the button clicked; anything unexpected is the safe answer of Escape. */
export function nativeDialogChoice<K extends NativeDialogKind>(kind: K, response: number): NativeDialogAnswer<K> {
  const spec = DIALOGS[kind]
  return ((spec.buttons as readonly string[])[response] ?? spec.cancel) as NativeDialogAnswer<K>
}
