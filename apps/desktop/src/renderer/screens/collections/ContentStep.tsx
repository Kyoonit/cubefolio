// Second step of the wizard: what the collection holds. The views (inventory icons, block views,
// entity portraits), all categories or a chosen list, the entity options and the languages of the
// names. A choice that would leave a view without a category is refused before the engine sees it.
import { ASSET_CATEGORIES, CAMERA_PRESETS, TROPICAL_FISH_MODES } from '@mas/contracts'
import { Plus, X } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button, IconButton } from '../../components/Button.tsx'
import { Checkbox } from '../../components/Checkbox.tsx'
import { Select } from '../../components/Select.tsx'
import { TextField } from '../../components/TextField.tsx'
import { ChoiceGroup } from './ChoiceGroup.tsx'
import { type Line } from './generationLogic.ts'
import { Section } from './PageParts.tsx'
import { errorOf, lineText } from './reasonText.ts'
import './screens.css'
import {
  addLanguage,
  BASE_LANGUAGE,
  CATEGORY_VIEW,
  isCategoryOn,
  removeLanguage,
  RENDER_VIEWS,
  setAllCategories,
  setCamera,
  setCategory,
  setView,
  type StepErrors,
  type WizardDraft,
} from './wizardLogic.ts'

export interface ContentStepProps {
  readonly draft: WizardDraft
  readonly onChange: (draft: WizardDraft) => void
  readonly errors: StepErrors
}

type CategoryMode = 'all' | 'choose'

export function ContentStep({ draft, onChange, errors }: ContentStepProps) {
  const { t } = useTranslation('collections')
  const { include, render } = draft
  const [code, setCode] = useState('')
  const [codeError, setCodeError] = useState<Line | null>(null)
  const chosen = include.categories !== 'all'

  const add = () => {
    if (code.trim() === '') return
    const outcome = addLanguage(draft.languages, code)
    if (outcome.ok) {
      onChange({ ...draft, languages: outcome.languages })
      setCode('')
      setCodeError(null)
    } else setCodeError(outcome.error)
  }

  return (
    <div className="mas-wizard">
      <Section heading={t('wizard.content.views')} sub={t('wizard.content.viewsSub')}>
        <div className="mas-wizard__checks">
          {RENDER_VIEWS.map((view) => (
            <Checkbox
              key={view}
              label={t(`view.${view}.label`)}
              description={t(`view.${view}.description`)}
              checked={include[view]}
              onChange={(on) => onChange({ ...draft, include: setView(include, view, on) })}
            />
          ))}
        </div>
        {errors.views === undefined ? null : <p className="mas-choices__error">{lineText(t, errors.views)}</p>}
      </Section>

      <Section heading={t('wizard.content.categories')} sub={t('wizard.content.categoriesSub')}>
        <ChoiceGroup<CategoryMode>
          legend={t('wizard.content.categoriesLegend')}
          value={chosen ? 'choose' : 'all'}
          options={[
            { value: 'all', label: t('wizard.content.allCategories'), description: t('wizard.content.allHint') },
            {
              value: 'choose',
              label: t('wizard.content.chooseCategories'),
              description: t('wizard.content.chooseHint'),
            },
          ]}
          onChange={(mode) => onChange({ ...draft, include: setAllCategories(include, mode === 'all') })}
        />
        {chosen ? (
          <div className="mas-wizard__checks">
            {ASSET_CATEGORIES.map((category) => (
              <Checkbox
                key={category}
                label={t(`category.${category}`)}
                description={t('wizard.content.categoryView', { view: t(`view.${CATEGORY_VIEW[category]}.label`) })}
                checked={isCategoryOn(include, category)}
                disabled={!include[CATEGORY_VIEW[category]]}
                onChange={(on) => onChange({ ...draft, include: setCategory(include, category, on) })}
              />
            ))}
          </div>
        ) : null}
        {errors.categories === undefined ? null : (
          <p className="mas-choices__error">{lineText(t, errors.categories)}</p>
        )}
      </Section>

      {include.entity ? (
        <Section heading={t('wizard.content.entities')} sub={t('wizard.content.entitiesSub')}>
          <div className="mas-wizard__checks">
            <Checkbox
              label={t('wizard.content.babies')}
              description={t('wizard.content.babiesHint')}
              checked={include.includeBabies}
              onChange={(includeBabies) => onChange({ ...draft, include: { ...include, includeBabies } })}
            />
          </div>
          <div className="mas-wizard__fields">
            <Select
              label={t('wizard.content.fish')}
              value={include.tropicalFish}
              options={TROPICAL_FISH_MODES.map((mode) => ({ value: mode, label: t(`fish.${mode}`) }))}
              onChange={(tropicalFish) => onChange({ ...draft, include: { ...include, tropicalFish } })}
              hint={t('wizard.content.fishHint')}
            />
          </div>
          <fieldset className="mas-choices">
            <legend className="mas-choices__legend">{t('wizard.content.cameras')}</legend>
            <div className="mas-wizard__checks">
              {CAMERA_PRESETS.map((camera) => (
                <Checkbox
                  key={camera}
                  label={t(`camera.${camera}`)}
                  checked={render.cameras.includes(camera)}
                  onChange={(on) => onChange({ ...draft, render: setCamera(render, camera, on) })}
                />
              ))}
            </div>
            <p className="mas-choices__hint">{t('wizard.content.camerasHint')}</p>
            {errors.cameras === undefined ? null : <p className="mas-choices__error">{lineText(t, errors.cameras)}</p>}
          </fieldset>
        </Section>
      ) : null}

      <Section heading={t('wizard.content.languages')} sub={t('wizard.content.languagesSub')}>
        <ul className="mas-chips" aria-label={t('wizard.content.languagesList')}>
          {draft.languages.map((language) =>
            language === BASE_LANGUAGE ? (
              <li key={language} className="mas-chip mas-chip--fixed">
                {language}
              </li>
            ) : (
              <li key={language} className="mas-chip">
                {language}
                <IconButton
                  size="sm"
                  icon={X}
                  label={t('wizard.content.removeLanguage', { code: language })}
                  onClick={() => onChange({ ...draft, languages: removeLanguage(draft.languages, language) })}
                />
              </li>
            ),
          )}
        </ul>
        <div className="mas-language-add">
          <TextField
            label={t('wizard.content.addLanguage')}
            value={code}
            onChange={(value) => {
              setCode(value)
              setCodeError(null)
            }}
            onEnter={add}
            placeholder={t('wizard.content.languagePlaceholder')}
            hint={t('wizard.content.languageHint')}
            {...(codeError === null ? errorOf(t, errors.languages) : { error: lineText(t, codeError) })}
            mono
          />
          <Button icon={Plus} onClick={add} disabled={code.trim() === ''}>
            {t('wizard.content.add')}
          </Button>
        </div>
      </Section>
    </div>
  )
}
