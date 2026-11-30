'use client'

import {
  appearanceLookOf,
  resolveAppearance,
  resolvedAppearanceSchema,
  type AppearanceSpec,
} from '@repo/domain/appearance'
import { useAppearance, useThemePreference } from '@repo/ui/providers'
import type { AppThemeTokens } from '@repo/ui/theme'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef } from 'react'

import {
  announceAppearanceVersion,
  appearanceChannel,
  appearanceVersionOf,
} from '@/lib/appearance/appearance-channel'
import { appearanceImageSrc, toThemeTokens } from '@/lib/appearance/to-theme-tokens'
import { useTRPC } from '@/trpc/client'

type Images = ReadonlyMap<string, { swatches: string[]; average: string }>

/**
 * The tokens of a stored look, or null when its resolved form does not pass the domain's schema
 * (И1: nothing unchecked reaches ui). A picture that is not among the user's is a solid ground.
 */
export function appearanceTokensOf(
  spec: AppearanceSpec,
  userId: string,
  images: Images,
): AppThemeTokens | null {
  const parsed = resolvedAppearanceSchema.safeParse(resolveAppearance(spec, { images }))
  if (!parsed.success) return null
  return toThemeTokens(parsed.data, {
    imageSrc: (imageId) => (images.has(imageId) ? appearanceImageSrc(userId, imageId) : null),
  })
}

const noImages: Images = new Map()

/**
 * Mounted once by the layout of the cabinet next to CabinetBrowserBridge; renders nothing
 * (docs/plan/109-appearance.md, §C.5). It keeps the look painted by UiProvider in step with the
 * account: a newer version read from `appearance.current` — after the agent changed it, on focus
 * of the window, or when another tab of this browser says so — is resolved, checked and painted.
 * A version not newer than the one painted is never applied, and nothing is applied over a draft
 * being previewed or in the safe mode (`/appearance-safe`).
 */
export function AppearanceBridge({ userId, safe = false }: { userId: string; safe?: boolean }) {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const { version: painted, setAppearance, previewing } = useAppearance()
  const { preference, setPreference } = useThemePreference()
  const applied = useRef(painted)

  const current = useQuery({
    ...trpc.appearance.current.queryOptions(),
    staleTime: 30_000,
    refetchOnWindowFocus: true,
    enabled: !safe,
  })
  const spec = current.data?.spec
  const wantsImages = spec?.background?.kind === 'image'
  const images = useQuery({
    ...trpc.appearance.images.list.queryOptions(),
    enabled: !safe && wantsImages,
  })

  // Another tab saved a look: read it again.
  useEffect(() => {
    if (safe) return
    const channel = appearanceChannel()
    if (!channel) return
    channel.onmessage = (event: MessageEvent) => {
      const version = appearanceVersionOf(event.data)
      if (version === null || version <= Math.max(applied.current, painted)) return
      void queryClient.invalidateQueries({ queryKey: trpc.appearance.current.queryKey() })
    }
    return () => channel.close()
  }, [safe, painted, queryClient, trpc])

  const version = current.data?.version ?? 0
  const imagesReady = !wantsImages || images.isSuccess || images.isError
  useEffect(() => {
    if (safe || previewing || !spec || !imagesReady) return
    if (version <= Math.max(applied.current, painted)) return
    const map: Images = images.data
      ? new Map(images.data.map((image) => [image.id, image]))
      : noImages
    const tokens = appearanceTokensOf(spec, userId, map)
    if (tokens === null) {
      console.error('[appearance] appearance_resolve_rejected')
      return
    }
    applied.current = version
    setAppearance({ version, tokens })
    // The scheme of the look, a ready look's included («Полночь» keeps the dark one).
    const scheme = appearanceLookOf(spec).scheme
    // A scheme kept on the account wins over this browser's cookie (Оф6).
    if (scheme !== 'device' && scheme !== preference) setPreference(scheme)
    announceAppearanceVersion(version)
  }, [
    safe,
    previewing,
    spec,
    version,
    painted,
    imagesReady,
    images.data,
    userId,
    preference,
    setAppearance,
    setPreference,
  ])

  return null
}
