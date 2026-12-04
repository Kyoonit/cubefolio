// Entry point of the demonstration page (development only): the styles, fonts and translations of the
// window plus the page's own strings, then the demonstration. Options are read from the address.
import '../styles/fonts.ts'
import '../styles/index.css'
import { createElement, StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { I18nextProvider } from 'react-i18next'
import { APP_RESOURCES, buildResources, mergeResources } from '../i18n/resources.ts'
import { createI18n } from '../i18n/setup.ts'
import { applyTheme } from '../styles/theme.ts'
import { ComponentsDemo, readDemoOptions } from './ComponentsDemo.tsx'

const container = document.getElementById('root')
if (container === null) throw new Error('components.html must hold <div id="root"></div>')

const options = readDemoOptions(window.location.search)
applyTheme(options.theme)
if (options.text === '150') document.documentElement.style.fontSize = '150%'

const missing: string[] = []
const i18n = createI18n({
  translations: mergeResources(
    APP_RESOURCES,
    buildResources(import.meta.glob<unknown>('./locales/en/*.json', { eager: true, import: 'default' })),
  ),
  onMissingKey: (namespace, key) => {
    missing.push(`${namespace}:${key}`)
    console.error(`Missing translation ${namespace}:${key}`)
  },
})
// Read by the browser check of the page.
Object.assign(window, { masDemoMissingKeys: missing })

createRoot(container).render(
  createElement(
    StrictMode,
    null,
    createElement(I18nextProvider, { i18n }, createElement(ComponentsDemo, { initial: options })),
  ),
)
