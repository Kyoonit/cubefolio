// Language of the window: English only (D-134, which replaces the English and French of D-18). The
// texts stay in translation files (locales/en/), so no string of the interface is hard-coded.

export const APP_LANGUAGES = ['en'] as const
export type AppLanguage = (typeof APP_LANGUAGES)[number]

export const FALLBACK_LANGUAGE: AppLanguage = 'en'
