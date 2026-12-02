// The zoom bar of the image viewer and of the comparator: zoom out, the zoom chosen from a list of
// values (fit, 25 % to 3 200 %), zoom in, and recentre. The list says the current zoom even when the
// wheel left it between two values.
import { ChevronDown, Crosshair, ZoomIn, ZoomOut } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { IconButton } from './Button.tsx'
import { Icon } from './Icon.tsx'
import { type ZoomPan } from './useZoomPan.ts'
import { MAX_SCALE, MIN_SCALE, matchingStep, ZOOM_STEPS } from './zoomLogic.ts'

const FIT = 'fit'
const CUSTOM = 'custom'

export interface ZoomControlsProps {
  readonly zoom: ZoomPan
  /** Nothing to zoom yet (image loading, missing). */
  readonly disabled?: boolean
}

export function ZoomControls({ zoom, disabled = false }: ZoomControlsProps) {
  const { t, i18n } = useTranslation('components')
  const percent = new Intl.NumberFormat(i18n.language, { style: 'percent', maximumFractionDigits: 0 })
  const step = matchingStep(zoom.view.scale)
  const value = zoom.fitted ? FIT : step === null ? CUSTOM : String(step)
  return (
    <div className="mas-zoombar" role="group" aria-label={t('zoom.label')}>
      <IconButton
        icon={ZoomOut}
        label={t('zoom.out')}
        size="sm"
        variant="secondary"
        disabled={disabled || zoom.view.scale <= MIN_SCALE}
        onClick={zoom.zoomOut}
      />
      <div className="mas-select mas-zoombar__select">
        <select
          className="mas-input mas-select__control mas-num"
          aria-label={t('zoom.level')}
          value={value}
          disabled={disabled}
          onChange={(event) => {
            const chosen = event.target.value
            if (chosen === FIT) zoom.recentre()
            else if (chosen !== CUSTOM) zoom.setScale(Number(chosen))
          }}
        >
          <option value={FIT}>{t('zoom.fit')}</option>
          {ZOOM_STEPS.map((scale) => (
            <option key={scale} value={String(scale)}>
              {percent.format(scale)}
            </option>
          ))}
          <option value={CUSTOM} disabled hidden>
            {percent.format(zoom.view.scale)}
          </option>
        </select>
        <Icon icon={ChevronDown} size="sm" className="mas-select__chevron" />
      </div>
      <IconButton
        icon={ZoomIn}
        label={t('zoom.in')}
        size="sm"
        variant="secondary"
        disabled={disabled || zoom.view.scale >= MAX_SCALE}
        onClick={zoom.zoomIn}
      />
      <IconButton
        icon={Crosshair}
        label={t('zoom.recentre')}
        size="sm"
        variant="secondary"
        disabled={disabled || zoom.fitted}
        onClick={zoom.recentre}
      />
    </div>
  )
}
