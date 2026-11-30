'use client'

import {
  appearanceLookOf,
  appearanceRefusalCodes,
  appearanceRefusalTexts,
  type AppearanceRefusalCode,
  type AppearanceSpec,
} from '@repo/domain/appearance'
import { useAppearance, useThemePreference } from '@repo/ui/providers'
import { useQueryClient } from '@tanstack/react-query'

import { announceAppearanceVersion } from '@/lib/appearance/appearance-channel'
import { useTRPC } from '@/trpc/client'

import { appearanceTokensOf } from './appearance-bridge'

// The account's look after the client changed it here (docs/plan/109-appearance.md, §E.7): the
// cached `appearance.current` takes the new version at once, so AppearanceBridge and every reader
// agree, and the other tabs of the browser hear of it.

export type AppearanceCurrent = {
  version: number
  spec: AppearanceSpec
  agentMayChange: boolean
  updatedBy: 'user' | 'agent' | null
  updatedAt: string | null
  themeId: string | null
}

type Images = ReadonlyMap<string, { swatches: string[]; average: string }>
type ImageRow = { id: string; swatches: string[]; average: string }

/** The domain's code of a refusal of tRPC, if it is one of the look's. */
export function appearanceRefusalOf(error: unknown): AppearanceRefusalCode | null {
  const code = (error as { data?: { domainCode?: unknown } | null } | null)?.data?.domainCode
  return typeof code === 'string' && (appearanceRefusalCodes as readonly string[]).includes(code)
    ? (code as AppearanceRefusalCode)
    : null
}

/** What the client reads for a failure: the refusal's own words, or the fallback. */
export function appearanceErrorText(error: unknown, fallback: string): string {
  const code = appearanceRefusalOf(error)
  return code ? appearanceRefusalTexts[code] : fallback
}

/**
 * Records a version the client just saved. With `userId` the look is also painted right away (the
 * settings, where a draft is on screen and must not flash back); without it AppearanceBridge
 * paints it from the cache on its next render.
 */
export function useCommitAppearance(userId?: string) {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const { setAppearance } = useAppearance()
  const { preference, setPreference } = useThemePreference()

  return (version: number, spec: AppearanceSpec, themeId: string | null = null) => {
    const key = trpc.appearance.current.queryKey()
    queryClient.setQueryData(key, (previous: AppearanceCurrent | undefined) => ({
      agentMayChange: true,
      ...previous,
      version,
      spec,
      themeId,
      updatedBy: 'user' as const,
      updatedAt: new Date().toISOString(),
    }))
    if (userId) {
      const rows = queryClient.getQueryData<ImageRow[]>(trpc.appearance.images.list.queryKey())
      const images: Images = new Map((rows ?? []).map((image) => [image.id, image]))
      const tokens = appearanceTokensOf(spec, userId, images)
      if (tokens) setAppearance({ version, tokens })
      // The bridge skips a version painted here, so the scheme the look keeps is set here too
      // (Оф6): a saved «Полночь» turns the cabinet dark without a reload.
      const scheme = appearanceLookOf(spec).scheme
      if (scheme !== 'device' && scheme !== preference) setPreference(scheme)
    }
    announceAppearanceVersion(version)
    void queryClient.invalidateQueries({ queryKey: key })
  }
}
