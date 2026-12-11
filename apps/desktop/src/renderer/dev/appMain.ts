// Entry point of the development page of the window (dev/app.html, served by Vite only, never
// built): the real application on the simulated engine of src/renderer/testing/, so that every
// screen can be seen and checked without Electron. Its images are synthetic drawings of the
// simulated world (never a texture or a render of the game). Options come from the address:
//   ?scenario=populated (default)   collections of every status, a preview to review, reports
//             first-run | empty-library | library-missing | generating | engine-crash | recovery
//             long-text              names, paths and messages as long as the contract allows
//             large-library          5,000 elements and a preview of 26.3 to review
//             huge-library           20,000 elements
//             expected-failures      the large library, one failure of its preview acknowledged as expected (D-248)
//             rendering              a first generation of every element of 26.3 that renders for
//                                    about four minutes: the live feed of the Rendering Studio
//   ?step=400       duration of one step of an operation, in milliseconds
//   ?text=150       text at 150 %
//   ?update=available | downloaded | failed | rate-limited | stalled | mirror
//                   the update of the application starts in this state (wave U2)
//   ?agents=available | installed | pack | fallback | signature | older | unavailable
//                   the agents pack of this version starts in this state (D-247)
//   ?cache=mismatch the check of the images a preview takes from the render cache finds other bytes (U7)
import '../styles/fonts.ts'
import '../styles/index.css'
import { mountApp } from '../shell/mount.ts'
import { isSimAgentsPreset } from '../testing/simulatedAgentPacks.ts'
import { isSimUpdatePreset } from '../testing/simulatedAppUpdate.ts'
import { createSimulatedEngine, scenarioFromSearch } from '../testing/simulatedEngine.ts'

const container = document.getElementById('root')
if (container === null) throw new Error('app.html must hold <div id="root"></div>')

const search = new URLSearchParams(window.location.search)
if (search.get('text') === '150') document.documentElement.style.fontSize = '150%'
const step = Number(search.get('step'))

const engine = createSimulatedEngine({
  scenario: scenarioFromSearch(window.location.search),
  ...(Number.isFinite(step) && step > 0 ? { stepMs: step } : {}),
  ...(search.get('cache') === 'mismatch' ? { renderCache: 'mismatch' as const } : {}),
})
const updatePreset = search.get('update')
if (isSimUpdatePreset(updatePreset)) engine.appUpdate.preset(updatePreset)
const agentsPreset = search.get('agents')
if (isSimAgentsPreset(agentsPreset)) engine.agentPacks.preset(agentsPreset)

const missing: string[] = []
const appState = mountApp(container, engine, {
  images: engine.imageUrls,
  onMissingKey: (namespace, key) => {
    missing.push(`${namespace}:${key}`)
    console.error(`Missing translation ${namespace}:${key}`)
  },
})

// Read by the browser checks of the page.
Object.assign(window, { masAppMissingKeys: missing, masSimulatedEngine: engine, masAppState: appState })
