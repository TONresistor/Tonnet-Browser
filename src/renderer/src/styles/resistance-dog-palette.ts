import type { PluginAPI } from 'tailwindcss/plugin'
import { BUILT_IN_THEME_COLORS, THEME_TOKEN_CSS_VARIABLES, THEME_TOKEN_KEYS } from '../../../shared/theme-tokens'

// Emit the stock palette as base CSS, before the renderer starts or after custom styles are removed.
export default function resistanceDogPalette({ addBase }: Pick<PluginAPI, 'addBase'>): void {
  const colors = BUILT_IN_THEME_COLORS['resistance-dog']
  addBase({
    ":root, [data-theme='resistance-dog']": Object.fromEntries(
      THEME_TOKEN_KEYS.map((key) => [THEME_TOKEN_CSS_VARIABLES[key], colors[key]])
    ),
  })
}
