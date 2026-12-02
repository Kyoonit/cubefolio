// The title bar is drawn by the window (titleBarStyle: 'hidden'); Windows keeps its three buttons
// over it (titleBarOverlay), coloured like the theme (docs/UI_DESIGN.md, sections 4 and 7).

export type WindowTheme = 'dark' | 'light'

/** Height of the title bar area the window leaves free for the buttons (CSS env(titlebar-area-height));
 * the same 36 px as the fallback of --mas-titlebar-height in src/renderer/styles/tokens.css. */
export const TITLE_BAR_HEIGHT = 36

/** Background of the application (docs/UI_DESIGN.md, section 4), shown before the page paints. */
export const WINDOW_BACKGROUND: Readonly<Record<WindowTheme, string>> = {
  dark: '#0f1115',
  light: '#f6f6f4',
}

/** Colour of the text of each theme, used for the symbols of the buttons. */
const SYMBOL_COLOR: Readonly<Record<WindowTheme, string>> = {
  dark: '#eceef2',
  light: '#16181d',
}

export interface TitleBarColors {
  readonly color: string
  readonly symbolColor: string
  readonly height: number
}

export function titleBarColors(theme: WindowTheme): TitleBarColors {
  return { color: WINDOW_BACKGROUND[theme], symbolColor: SYMBOL_COLOR[theme], height: TITLE_BAR_HEIGHT }
}
