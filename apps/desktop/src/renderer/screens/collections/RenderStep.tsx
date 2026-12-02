// Third step of the wizard: how the images are drawn. Size, supersampling, enchantment glint,
// entity scale and margin, starting from Settings' render defaults or the default profile.
import { ENTITY_SCALE_MODES, GLINT_MODES, MAX_PADDING_PERCENT, SUPERSAMPLE_FACTORS } from '@mas/contracts'
import { useTranslation } from 'react-i18next'
import { Select } from '../../components/Select.tsx'
import { TextField } from '../../components/TextField.tsx'
import { ChoiceGroup } from './ChoiceGroup.tsx'
import { formatNumber } from './format.ts'
import { errorOf } from './reasonText.ts'
import './screens.css'
import { sizeChoices, type ProfileRender, type StepErrors, type WizardDraft } from './wizardLogic.ts'

export interface RenderStepProps {
  readonly draft: WizardDraft
  readonly onChange: (draft: WizardDraft) => void
  readonly errors: StepErrors
  /** The values come from Settings' render defaults. */
  readonly fromSettings: boolean
}

type Supersample = ProfileRender['supersample']

export function RenderStep({ draft, onChange, errors, fromSettings }: RenderStepProps) {
  const { t, i18n } = useTranslation('collections')
  const language = i18n.language
  const { render } = draft
  const setRender = (next: Partial<ProfileRender>) => onChange({ ...draft, render: { ...render, ...next } })

  return (
    <div className="mas-wizard">
      <p className="mas-page__muted">
        {fromSettings ? t('wizard.render.fromSettings') : t('wizard.render.fromDefault')}
      </p>
      <div className="mas-wizard__fields">
        <Select
          label={t('wizard.render.size')}
          value={String(render.size)}
          options={sizeChoices(render.size).map((size) => ({
            value: String(size),
            label: t('wizard.render.sizeValue', { size: formatNumber(language, size) }),
          }))}
          onChange={(value) => setRender({ size: Number(value) })}
          hint={t('wizard.render.sizeHint')}
          {...errorOf(t, errors.size)}
        />
        <TextField
          label={t('wizard.render.padding')}
          value={draft.paddingText}
          onChange={(paddingText) => onChange({ ...draft, paddingText })}
          hint={t('wizard.render.paddingHint', { max: MAX_PADDING_PERCENT })}
          {...errorOf(t, errors.padding)}
        />
      </div>
      <ChoiceGroup
        legend={t('wizard.render.supersample')}
        value={String(render.supersample)}
        options={SUPERSAMPLE_FACTORS.map((factor) => ({
          value: String(factor),
          label: t('wizard.render.supersampleValue', { factor }),
          description: t(`wizard.render.supersampleHint.${factor}`),
        }))}
        onChange={(value) => setRender({ supersample: Number(value) as Supersample })}
      />
      <ChoiceGroup
        legend={t('wizard.render.glint')}
        value={render.glint}
        options={GLINT_MODES.map((mode) => ({
          value: mode,
          label: t(`glint.${mode}`),
          description: t(`wizard.render.glintHint.${mode}`),
        }))}
        onChange={(glint) => setRender({ glint })}
      />
      {draft.include.entity ? (
        <ChoiceGroup
          legend={t('wizard.render.scale')}
          value={render.entityScale}
          options={ENTITY_SCALE_MODES.map((mode) => ({
            value: mode,
            label: t(`scale.${mode}`),
            description: t(`wizard.render.scaleHint.${mode}`),
          }))}
          onChange={(entityScale) => setRender({ entityScale })}
        />
      ) : null}
    </div>
  )
}
