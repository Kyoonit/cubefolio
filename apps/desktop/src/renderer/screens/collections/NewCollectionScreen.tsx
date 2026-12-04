// The new-collection wizard (F-501): version, content, render, then a recap that ends with
// `collections.create`. Each step is checked before the next one; the collection is created empty
// and opens on its page, where it is generated.
import { type IpcError } from '@mas/contracts/ipc'
import { ArrowLeft, ArrowRight, Check } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../../components/Button.tsx'
import { ScreenHeader } from '../../components/ScreenHeader.tsx'
import { WizardSteps } from '../../components/WizardSteps.tsx'
import { useNavigation } from '../../navigation/navigation.ts'
import { useAppState } from '../../state/appStateContext.ts'
import { useStore } from '../../state/useStore.ts'
import { ContentStep } from './ContentStep.tsx'
import { useFolderCheck } from './FolderPreview.tsx'
import { RecapStep } from './RecapStep.tsx'
import { RenderStep } from './RenderStep.tsx'
import './screens.css'
import { useEngineQuery } from './useEngineQuery.ts'
import { VersionStep, type VersionFilters } from './VersionStep.tsx'
import {
  buildCreatePayload,
  firstInvalidStep,
  hasErrors,
  initialDraft,
  stepErrors,
  takenIdsOf,
  WIZARD_STEPS,
  type WizardStepId,
} from './wizardLogic.ts'

const NO_ERRORS = {}

export function NewCollectionScreen() {
  const { t } = useTranslation('collections')
  const app = useAppState()
  const navigation = useNavigation()
  const rows = useStore(app.collections, (state) => state.rows)
  const creating = useStore(app.collections, (state) => state.pending === 'create')
  const renderDefaults = useStore(app.settings, (state) => state.view.data?.settings.renderDefaults ?? null)
  const versions = useEngineQuery('versions.list', {})
  const [draft, setDraft] = useState(() => initialDraft(renderDefaults))
  const [step, setStep] = useState(0)
  const [filters, setFilters] = useState<VersionFilters>({ showSnapshots: false, showAll: false })
  const [checked, setChecked] = useState<ReadonlySet<WizardStepId>>(new Set())
  const [createError, setCreateError] = useState<IpcError | null>(null)

  useEffect(() => {
    if (app.collections.getState().list.status === 'idle') void app.collections.loadList()
  }, [app])

  const taken = takenIdsOf(rows)
  const folder = useFolderCheck(undefined, draft.name)
  const context = { versions: versions.data, taken }
  const stepId: WizardStepId = WIZARD_STEPS[step] ?? 'recap'
  const errors = checked.has(stepId) ? stepErrors(stepId, draft, context) : NO_ERRORS
  const payload = buildCreatePayload(draft, context)

  const goTo = (index: number) => {
    // Forward only as far as the first step that is not valid; back always.
    const invalid = firstInvalidStep(draft, context)
    const limit = invalid === null ? WIZARD_STEPS.length - 1 : WIZARD_STEPS.indexOf(invalid)
    if (index > limit) {
      setChecked(new Set([...checked, ...WIZARD_STEPS.slice(0, limit + 1)]))
      setStep(limit)
    } else setStep(index)
    setCreateError(null)
  }

  const next = () => {
    setChecked(new Set([...checked, stepId]))
    // A taken folder is said under the name field: the step does not end until another name is chosen.
    if (stepId === 'version' && folder.taken) return
    if (!hasErrors(stepErrors(stepId, draft, context))) setStep(step + 1)
  }

  const create = async () => {
    if (payload === null) {
      goTo(WIZARD_STEPS.length - 1)
      return
    }
    setCreateError(null)
    const outcome = await app.collections.create(payload)
    if (outcome.ok) navigation.navigate({ screen: 'collection', id: outcome.value.collection.id })
    else setCreateError(outcome.error)
  }

  return (
    <div className="mas-page">
      <div>
        <Button
          variant="quiet"
          size="sm"
          icon={ArrowLeft}
          onClick={() => navigation.navigate({ screen: 'collections' })}
        >
          {t('detail.backToList')}
        </Button>
      </div>
      <ScreenHeader title={t('wizard.title')} description={t('wizard.description')} />
      <WizardSteps
        label={t('wizard.stepsLabel')}
        steps={WIZARD_STEPS.map((id) => ({ id, label: t(`wizard.steps.${id}`) }))}
        current={step}
        onSelect={goTo}
      />
      <section className="mas-wizard" aria-label={t(`wizard.steps.${stepId}`)}>
        {stepId === 'version' ? (
          <VersionStep
            draft={draft}
            onChange={setDraft}
            errors={errors}
            versions={versions}
            taken={taken}
            folder={folder}
            filters={filters}
            onFilters={setFilters}
          />
        ) : null}
        {stepId === 'content' ? <ContentStep draft={draft} onChange={setDraft} errors={errors} /> : null}
        {stepId === 'render' ? (
          <RenderStep draft={draft} onChange={setDraft} errors={errors} fromSettings={renderDefaults !== null} />
        ) : null}
        {stepId === 'recap' && payload !== null ? (
          <RecapStep payload={payload} onEdit={(id) => goTo(WIZARD_STEPS.indexOf(id))} error={createError} />
        ) : null}
        <div className="mas-wizard__nav">
          {step === 0 ? (
            <Button variant="quiet" onClick={() => navigation.navigate({ screen: 'collections' })}>
              {t('common:actions.cancel')}
            </Button>
          ) : (
            <Button variant="quiet" icon={ArrowLeft} onClick={() => goTo(step - 1)}>
              {t('common:actions.back')}
            </Button>
          )}
          <div className="mas-wizard__nav-end">
            {stepId === 'recap' ? (
              <Button
                variant="primary"
                icon={Check}
                loading={creating}
                disabled={payload === null || folder.taken}
                onClick={() => void create()}
              >
                {t('wizard.create')}
              </Button>
            ) : (
              <Button variant="primary" trailingIcon={ArrowRight} onClick={next}>
                {t('common:actions.next')}
              </Button>
            )}
          </div>
        </div>
      </section>
    </div>
  )
}
