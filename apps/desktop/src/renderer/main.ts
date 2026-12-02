// Entry point of the window: the application on the bridge of the preload script (window.mas).
// Without a bridge, an explicit error screen: the real window never falls back on the simulated
// engine of src/renderer/testing/, which is never imported here.
// A .ts file without JSX, so that its name follows the camelCase rule of mas/filename-case.
import './styles/fonts.ts'
import './styles/index.css'
import { findBridge } from './ipc/bridge.ts'
import { mountApp, mountBridgeMissing, type MountOptions } from './shell/mount.ts'

const container = document.getElementById('root')
if (container === null) throw new Error('index.html must hold <div id="root"></div>')

const options: MountOptions = import.meta.env.DEV
  ? {
      onMissingKey: (language, namespace, key) =>
        console.error(`Missing translation ${namespace}:${key} (${language})`),
    }
  : {}

const bridge = findBridge()
if (bridge === null) mountBridgeMissing(container, options)
else mountApp(container, bridge, options)
