// i18next for the window: English only (D-134), resources bundled, initialised synchronously so
// the first frame is already translated. React reads it through react-i18next (useTranslation).
import i18next, { type i18n as I18n } from 'i18next'
import { initReactI18next } from 'react-i18next'
import { APP_LANGUAGES, FALLBACK_LANGUAGE, type AppLanguage } from './languages.ts'
import { APP_RESOURCES, DEFAULT_NAMESPACE, type TranslationResources } from './resources.ts'

export interface I18nOptions {
  readonly language: AppLanguage
  /** Defaults to the translations of the application. */
  readonly translations?: TranslationResources
  /** Called for a key missing in the shown language (development: a missing key is a defect). */
  readonly onMissingKey?: (language: string, namespace: string, key: string) => void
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
    lng: options.language,
    fallbackLng: FALLBACK_LANGUAGE,
    supportedLngs: [...APP_LANGUAGES],
    load: 'languageOnly',
    initAsync: false,
    returnEmptyString: false,
    // React escapes what it renders.
    interpolation: { escapeValue: false },
    ...(onMissingKey === undefined
      ? {}
      : {
          saveMissing: true,
          // Report the language shown, not the fallback the key was then looked up in.
          saveMissingTo: 'current' as const,
          missingKeyHandler: (languages: readonly string[], namespace: string, key: string) => {
            onMissingKey(languages.join(','), namespace, key)
          },
        }),
  })
  if (typeof document !== 'undefined') {
    document.documentElement.lang = instance.language
    instance.on('languageChanged', (language: string) => {
      document.documentElement.lang = language
    })
  }
  return instance
}
