// i18next for the window: English only (D-134), resources bundled, initialised synchronously so
// the first frame is already translated. React reads it through react-i18next (useTranslation).
import i18next, { type i18n as I18n } from 'i18next'
import { initReactI18next } from 'react-i18next'
import { APP_LANGUAGE, APP_RESOURCES, DEFAULT_NAMESPACE, type TranslationResources } from './resources.ts'

export interface I18nOptions {
  /** Defaults to the translations of the application. */
  readonly translations?: TranslationResources
  /** Called for a key missing from locales/en/ (development: a missing key is a defect). */
  readonly onMissingKey?: (namespace: string, key: string) => void
}

/** Creates and initialises an i18next instance, and makes it the one react-i18next uses. */
export function createI18n(options: I18nOptions): I18n {
  const translations = options.translations ?? APP_RESOURCES
  const instance = i18next.createInstance()
  const onMissingKey = options.onMissingKey
  void instance.use(initReactI18next).init({
    resources: translations.resources,
    ns: [...translations.namespaces],
    defaultNS: DEFAULT_NAMESPACE,
    lng: APP_LANGUAGE,
    fallbackLng: false,
    supportedLngs: [APP_LANGUAGE],
    load: 'languageOnly',
    initAsync: false,
    returnEmptyString: false,
    // React escapes what it renders.
    interpolation: { escapeValue: false },
    ...(onMissingKey === undefined
      ? {}
      : {
          saveMissing: true,
          saveMissingTo: 'current' as const,
          missingKeyHandler: (_languages: readonly string[], namespace: string, key: string) => {
            onMissingKey(namespace, key)
          },
        }),
  })
  if (typeof document !== 'undefined') document.documentElement.lang = APP_LANGUAGE
  return instance
}
