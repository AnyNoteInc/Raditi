import {
  appearancePresetIds,
  appearancePresets,
  type AppearancePresetId,
  type AppearanceSpec,
} from '@repo/domain/appearance'
import { defaultAppThemeTokens, type AppThemeTokens } from '@repo/ui/theme'

import { appearanceTokensOf } from './appearance-bridge'

// The ready looks as the gallery and `/themes` show them (docs/plan/109-appearance.md, §A.8).

const noImages = new Map<string, { swatches: string[]; average: string }>()
const cache = new Map<AppearancePresetId, AppThemeTokens>()

/** The tokens of a ready look on its own, resolved once. */
export function presetTokens(id: AppearancePresetId): AppThemeTokens {
  const known = cache.get(id)
  if (known) return known
  const spec: AppearanceSpec = id === 'raditi' ? { v: 1 } : { v: 1, preset: id }
  const tokens = appearanceTokensOf(spec, '', noImages) ?? defaultAppThemeTokens
  cache.set(id, tokens)
  return tokens
}

/** The ready looks offered in the settings and by `/themes`. */
export function offeredPresets(): AppearancePresetId[] {
  return [...appearancePresetIds]
}

export function presetName(id: AppearancePresetId): string {
  return appearancePresets[id].name
}
