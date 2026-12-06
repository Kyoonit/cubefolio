// Third step of the wizard: how the images are drawn. Sizes (one or several: the largest is rendered
// by the game, the smaller ones are derived by the exports, D-153), supersampling, enchantment glint,
// entity scale and margin, starting from Settings' render defaults or the default profile.
import { ENTITY_SCALE_MODES, GLINT_MODES, MAX_PADDING_PERCENT, sortedSizes, SUPERSAMPLE_FACTORS } from '@mas/contracts'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { TextField } from '../../components/TextField.tsx'
import { SizeChecks } from '../exports/SizeChecks.tsx'
import { sizeRatio } from '../exports/sizeLogic.ts'
import { ChoiceGroup } from './ChoiceGroup.tsx'
import { formatList, formatNumber } from './format.ts'
import { errorOf } from './reasonText.ts'
import './screens.css'
import {
  chooseSize,
  sizeChoices,
  unevenDraftSizes,
  type ProfileRender,
  type StepErrors,
  type WizardDraft,
} from './wizardLogic.ts'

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
  // A size outside the presets that the draft held when the step opened stays offered once unticked.
  const [opened] = useState(() => sizeChoices(draft))
  const offered = sortedSizes([...opened, ...sizeChoices(draft)])
  const several = draft.sizes.length >= 2
  const uneven = unevenDraftSizes(draft)
  const masterText = t('wizard.render.sizeValue', { size: formatNumber(language, render.size) })

  return (
    <div className="mas-wizard">
      <p className="mas-page__muted">
        {fromSettings ? t('wizard.render.fromSettings') : t('wizard.render.fromDefault')}
      </p>
      <SizeChecks<number>
        legend={t('wizard.render.sizes')}
        options={offered.map((size) => {
          const chosen = several && draft.sizes.includes(size)
          return {
            value: size,
            label: t('wizard.render.sizeValue', { size: formatNumber(language, size) }),
            ...(!chosen
              ? {}
              : {
                  description: size === render.size ? t('wizard.render.sizeMaster') : t('wizard.render.sizeDerived'),
                }),
          }
        })}
        chosen={draft.sizes}
        onToggle={(size, on) => onChange(chooseSize(draft, size, on))}
        hint={several ? t('wizard.render.sizesHintSeveral', { size: masterText }) : t('wizard.render.sizesHint')}
        {...(uneven.length === 0
          ? {}
          : {
              warning: t('wizard.render.sizesUneven', {
                count: uneven.length,
                sizes: formatList(
                  language,
                  uneven.map((size) =>
                    t('wizard.render.sizeRatio', {
                      size: formatNumber(language, size),
                      ratio: formatNumber(language, sizeRatio(render.size, size)),
                    }),
                  ),
                ),
                master: masterText,
              }),
            })}
        {...errorOf(t, errors.size)}
      />
      <div className="mas-wizard__fields">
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
