// What the window shows for the instant before the application is ready: the product name and a
// quiet spinner. No step, no button: it is replaced as soon as the shell mounts.
import { useTranslation } from 'react-i18next'
import { Spinner } from './Spinner.tsx'

export function StartupScreen({ productName }: { readonly productName: string }) {
  const { t } = useTranslation('components')
  return (
    <div className="mas-startup" role="status">
      <Spinner size="lg" />
      <p className="mas-startup__name">{productName}</p>
      <p className="mas-startup__text">{t('startup.starting')}</p>
    </div>
  )
}
