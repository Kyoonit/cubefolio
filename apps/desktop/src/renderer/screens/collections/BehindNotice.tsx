// D-246: the elements of a collection whose image is older than its version (left undecided or
// rejected at an update), named, with the way to bring them up to date. Shown on the page of the
// collection, so that "is my collection up to date" has a true answer there.
import { type CollectionDetail } from '@mas/contracts/ipc'
import { RefreshCw } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { breakable } from '../../components/BreakableText.tsx'
import { Button } from '../../components/Button.tsx'
import { useNavigation } from '../../navigation/navigation.ts'
import { Banner } from './PageParts.tsx'

/** The keys named on the page; the rest is counted. */
const SHOWN = 8

export function BehindNotice({ detail }: { readonly detail: CollectionDetail }) {
  const { t } = useTranslation('collections')
  const navigation = useNavigation()
  const behind = detail.counts?.behind ?? null
  if (behind === null || behind.count === 0) return null
  const manifest = detail.show.collection
  const shown = behind.keys.slice(0, SHOWN)
  const more = behind.count - shown.length
  return (
    <Banner
      tone="warning"
      heading={t('detail.behind.title', { count: behind.count, version: manifest.minecraftVersion })}
      actions={
        <Button
          size="sm"
          icon={RefreshCw}
          onClick={() => navigation.navigate({ screen: 'updates', collectionId: manifest.id })}
        >
          {t('detail.behind.open')}
        </Button>
      }
    >
      <p>{t('detail.behind.body', { version: manifest.minecraftVersion })}</p>
      <ul className="mas-chips" aria-label={t('detail.behind.keys')}>
        {shown.map((key) => (
          <li key={key} className="mas-chip mas-chip--fixed mas-page__mono">
            {breakable(key)}
          </li>
        ))}
        {more > 0 ? <li className="mas-chip mas-chip--fixed">{t('detail.behind.more', { count: more })}</li> : null}
      </ul>
    </Banner>
  )
}
