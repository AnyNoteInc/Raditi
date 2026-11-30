import { appearancePresets, type AppearanceSpec } from '@repo/domain/appearance'

import { appearanceText } from './appearance-texts'
import { hasOwnSettings, presetOf } from './spec-edit'

/**
 * What the look of the account is called on «Общее» (docs/plan/109-appearance.md, §E.7): the saved
 * look it was applied from, else its ready look, «со своими настройками» when changed after that.
 */
export function appearanceName(
  spec: AppearanceSpec,
  themeId: string | null,
  themes: readonly { id: string; name: string }[] = [],
): string {
  const theme = themeId === null ? undefined : themes.find((one) => one.id === themeId)
  if (theme) return theme.name
  const name = appearancePresets[presetOf(spec)].name
  return hasOwnSettings(spec) ? `${name}, ${appearanceText.generalCustom}` : name
}
