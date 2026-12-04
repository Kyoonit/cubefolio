// Last step of the wizard: what will be created, each part with a way back to its step, and what
// creating does (an empty collection: nothing is rendered until Generate).
import { type IpcError } from '@mas/contracts/ipc'
import { Pencil } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button } from '../../components/Button.tsx'
import { ErrorState } from '../../components/ErrorState.tsx'
import { PropertyList } from '../../components/PropertyList.tsx'
import { Card, Section } from './PageParts.tsx'
import { errorProps } from './errorProps.ts'
import { collectionSizesText, entitiesText, renderText, categoriesText, viewsText } from './profileText.ts'
import { formatList } from './format.ts'
import './screens.css'
import { type CreatePayload, type WizardStepId } from './wizardLogic.ts'

export interface RecapStepProps {
  readonly payload: CreatePayload
  readonly onEdit: (step: WizardStepId) => void
  readonly error: IpcError | null
}

export function RecapStep({ payload, onEdit, error }: RecapStepProps) {
  const { t, i18n } = useTranslation('collections')
  const language = i18n.language
  const { profile } = payload
  const edit = (step: WizardStepId) => (
    <Button variant="quiet" size="sm" icon={Pencil} onClick={() => onEdit(step)}>
      {t('wizard.recap.edit')}
    </Button>
  )

  return (
    <div className="mas-wizard">
      <div className="mas-page__columns">
        <Section heading={t('wizard.recap.collection')} actions={edit('version')}>
          <PropertyList
            items={[
              { id: 'name', label: t('wizard.recap.name'), value: payload.name },
              { id: 'id', label: t('wizard.recap.id'), value: payload.id ?? '', mono: true },
              { id: 'kind', label: t('wizard.recap.kind'), value: t(`kind.${payload.kind}`) },
              { id: 'version', label: t('wizard.recap.version'), value: payload.minecraftVersion, mono: true },
            ]}
          />
        </Section>
        <Section heading={t('wizard.recap.content')} actions={edit('content')}>
          <PropertyList
            items={[
              { id: 'views', label: t('wizard.recap.views'), value: viewsText(t, language, profile.include) },
              {
                id: 'categories',
                label: t('wizard.recap.categories'),
                value: categoriesText(t, language, profile.include),
              },
              { id: 'entities', label: t('profile.entities'), value: entitiesText(t, language, profile) },
              {
                id: 'names',
                label: t('profile.names'),
                value: formatList(language, [...profile.languages]),
                mono: true,
              },
            ]}
          />
        </Section>
        <Section heading={t('wizard.recap.render')} actions={edit('render')}>
          <PropertyList
            items={[
              { id: 'render', label: t('profile.render'), value: renderText(t, language, profile.render) },
              { id: 'sizes', label: t('profile.sizes'), value: collectionSizesText(t, language, profile) },
            ]}
          />
        </Section>
      </div>
      <Card>
        <h2 className="mas-card__title">{t('wizard.recap.nextTitle')}</h2>
        <ul className="mas-page__stack">
          <li>{t('wizard.recap.next.empty')}</li>
          <li>{t('wizard.recap.next.generate')}</li>
          <li>{t('wizard.recap.next.untouched')}</li>
        </ul>
      </Card>
      {error === null ? null : (
        <ErrorState
          size="inline"
          title={t('wizard.recap.refused')}
          untouched={t('wizard.recap.nothingCreated')}
          {...errorProps(i18n, error)}
        />
      )}
    </div>
  )
}
