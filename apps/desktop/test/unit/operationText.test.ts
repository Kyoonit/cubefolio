// The words and the screen of an import operation (waves U6A, U6B): a pack or mod import works on no
// collection; it is named after what it keeps and leads to Collections, where each collection's
// Environment screen adds what was kept.
import { type OperationSnapshot } from '@mas/contracts/ipc'
import { type i18n as I18n } from 'i18next'
import { describe, expect, it } from 'vitest'
import { operationSubject, operationTarget } from '../../src/renderer/shell/operationText.ts'

const i18n = { t: (key: string) => key } as unknown as I18n

const operation = (kind: 'pack-import' | 'mod-import'): OperationSnapshot =>
  ({ kind, collectionId: null }) as unknown as OperationSnapshot

describe('import operations', () => {
  it('names a mod import "Mods" and a pack import "Packs"', () => {
    expect(operationSubject(i18n, operation('mod-import'), () => null)).toBe('shell:operation.subject.mods')
    expect(operationSubject(i18n, operation('pack-import'), () => null)).toBe('shell:operation.subject.packs')
  })

  it('leads both to Collections', () => {
    expect(operationTarget(operation('mod-import'))).toEqual({ screen: 'collections' })
    expect(operationTarget(operation('pack-import'))).toEqual({ screen: 'collections' })
  })
})
