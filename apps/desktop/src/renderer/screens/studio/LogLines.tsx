// Lines of a session journal: the time, the level (badge: colour and word), the source and the
// message, which wraps (never a box that scrolls). Shared by the studio (its last lines) and the
// page of the full journal.
import { type StudioLogLine } from '@mas/contracts/ipc'
import { useTranslation } from 'react-i18next'
import { StatusBadge } from '../../components/StatusBadge.tsx'
import { formatTime } from '../../shell/format.ts'
import { levelBadge } from './studioLogic.ts'
import './studio.css'

export interface LogLinesProps {
  readonly lines: readonly StudioLogLine[]
  /** Number of the first line (from 1), shown before each line; none for the last lines. */
  readonly firstNumber?: number
  readonly label: string
}

export function LogLines({ lines, firstNumber, label }: LogLinesProps) {
  const { t, i18n } = useTranslation('studio')
  return (
    <ol className="mas-studio-log" aria-label={label} start={firstNumber}>
      {lines.map((line, index) => (
        <li
          // The journal only grows: a line keeps its place on the page.
          key={`${firstNumber ?? 0}-${index}`}
          className="mas-studio-log__line"
          data-level={line.level}
        >
          <span className="mas-studio-log__meta">
            {firstNumber === undefined ? null : (
              <span className="mas-studio-log__number mas-num">{firstNumber + index}</span>
            )}
            <span className="mas-studio-log__time mas-num">
              {line.at === null ? t('log.noTime') : formatTime(line.at, i18n.language)}
            </span>
            <StatusBadge status={levelBadge(line.level)}>{t(`log.level.${line.level}`)}</StatusBadge>
            <span className="mas-studio-log__source">{t(`log.source.${line.source}`)}</span>
          </span>
          <span className="mas-studio-log__message mas-mono">{line.message}</span>
        </li>
      ))}
    </ol>
  )
}
