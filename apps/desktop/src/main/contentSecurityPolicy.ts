// The content security policy of the window (wave 07, section 6.2). The production policy is the
// one written in src/renderer/index.html (a test compares them); the development policy replaces it
// only when Vite serves the window (npm run dev), for its module reloading. `frame-ancestors` is
// left out: a meta element cannot carry it (Chromium ignores it and logs an error), and the window
// is never framed (navigation and new windows are refused, src/main/security.ts).

export const PRODUCTION_CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data: mas-asset:",
  "font-src 'self'",
  "connect-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
  "object-src 'none'",
].join('; ')

/**
 * Vite's development server injects an inline preamble (React refresh) and inline styles, and
 * reloads modules over a local WebSocket: nothing else is loosened, and nothing remote is allowed.
 */
export const DEVELOPMENT_CSP = [
  "default-src 'none'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: mas-asset:",
  "font-src 'self' data:",
  "connect-src 'self' ws://localhost:* ws://127.0.0.1:*",
  "base-uri 'none'",
  "form-action 'none'",
  "object-src 'none'",
].join('; ')

const CSP_META = /(<meta\s+http-equiv="Content-Security-Policy"\s+content=")([^"]*)("\s*\/?>)/

/** The policy written in an HTML page, or null. */
export function readCsp(html: string): string | null {
  return CSP_META.exec(html)?.[2] ?? null
}

/** The page with its policy replaced; throws when the page has none (it must never lose it). */
export function replaceCsp(html: string, policy: string): string {
  if (readCsp(html) === null) throw new Error('the page has no Content-Security-Policy meta element')
  return html.replace(CSP_META, (_match, start: string, _old: string, end: string) => `${start}${policy}${end}`)
}
