'use client'

import {
  appearanceSpecSchema,
  resolveAppearance,
  type AppearanceSpec,
  type ResolvedAppearance,
} from '@repo/domain/appearance'
import { useAppearance, useThemePreference } from '@repo/ui/providers'
import type { ThemePreference } from '@repo/ui/theme'
import { useMutation, useQuery } from '@tanstack/react-query'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { useTRPC } from '@/trpc/client'

import { appearanceRefusalOf, useCommitAppearance } from './appearance-account'
import { appearanceTokensOf } from './appearance-bridge'
import { pinnedScheme, sameSpec } from './spec-edit'

// The draft of «Настройки → Оформление» (docs/plan/109-appearance.md, §E.7, И4): every change is
// painted on the whole cabinet through `preview`, nothing is saved until «Сохранить», and the draft
// is dropped when the page is left. The draft remembers the version it started from, so a save
// over a change made meanwhile — in another window or by the agent — is refused, not lost.

const EMPTY: AppearanceSpec = Object.freeze({ v: 1 }) as AppearanceSpec
/** A colour picker fires on every move: one repaint per this many milliseconds at most. */
const PREVIEW_DELAY_MS = 60

type Images = ReadonlyMap<string, { swatches: string[]; average: string }>
const noImages: Images = new Map()

export type AppearanceUndo = {
  message: string
  spec: AppearanceSpec
  version: number
  /** The look the change left, to tell a change of the look since from a bump of the version alone. */
  after: AppearanceSpec
}

export type AppearanceDraft = {
  /** The account's look is still loading or failed to load. */
  status: 'pending' | 'error' | 'ready'
  retry: () => void
  /** The saved version; 0 while the account has none. */
  version: number
  /** What the account keeps. */
  saved: AppearanceSpec
  /** What the form shows: the draft, or the saved look. */
  spec: AppearanceSpec
  /** The spec as the resolver reads it, with its adjustments. */
  resolved: ResolvedAppearance
  agentMayChange: boolean
  themeId: string | null
  dirty: boolean
  /** The draft does not pass the schema (cannot happen from the form, but never saved if so). */
  invalid: boolean
  change: (next: AppearanceSpec) => void
  discard: () => void
  save: () => void
  saving: boolean
  saveError: 'conflict' | 'failed' | null
  /** «Загрузить новое»: drops the draft and reads the account's look again. */
  reload: () => void
  /** Records a version saved elsewhere on the page (a reset, a saved look applied). */
  committed: (
    version: number,
    spec: AppearanceSpec,
    message: string,
    before: AppearanceSpec,
    themeId?: string | null,
  ) => void
  /** «Вернуть как было» of the last change, while it is offered. */
  undo: AppearanceUndo | null
  undoNow: () => void
  dismissUndo: () => void
  undoing: boolean
  undoError: boolean
}

export function useAppearanceDraft({
  userId,
  savedMessage,
}: {
  userId: string
  /** The words of the Snackbar after «Сохранить». */
  savedMessage: string
}): AppearanceDraft {
  const trpc = useTRPC()
  const { preview } = useAppearance()
  const { preference, setPreference } = useThemePreference()
  const commit = useCommitAppearance(userId)

  const current = useQuery({ ...trpc.appearance.current.queryOptions(), staleTime: 30_000 })
  const saved = current.data?.spec ?? EMPTY
  const version = current.data?.version ?? 0

  const [draft, setDraft] = useState<{
    spec: AppearanceSpec
    from: number
    /** The saved look the draft started from. */
    base: AppearanceSpec
  } | null>(null)
  const [saveError, setSaveError] = useState<'conflict' | 'failed' | null>(null)
  const [undo, setUndo] = useState<AppearanceUndo | null>(null)
  const [undoError, setUndoError] = useState(false)
  // The device's scheme before the draft pinned another one, to give it back on «Отменить».
  const preferenceBefore = useRef<ThemePreference | null>(null)

  const spec = draft?.spec ?? saved
  const dirty = draft !== null && !sameSpec(draft.spec, saved)
  const invalid = draft !== null && !appearanceSpecSchema.safeParse(draft.spec).success
  const resolved = useMemo(() => resolveAppearance(spec), [spec])

  const wantsImages = spec.background?.kind === 'image'
  const images = useQuery({ ...trpc.appearance.images.list.queryOptions(), enabled: wantsImages })
  const imageMap: Images = useMemo(
    () => (images.data ? new Map(images.data.map((image) => [image.id, image])) : noImages),
    [images.data],
  )

  // The draft on the whole cabinet, a moment after the last change.
  useEffect(() => {
    if (!dirty || invalid || draft === null) {
      preview(null)
      return
    }
    const timer = setTimeout(() => {
      const tokens = appearanceTokensOf(draft.spec, userId, imageMap)
      if (tokens) preview(tokens)
    }, PREVIEW_DELAY_MS)
    return () => clearTimeout(timer)
  }, [dirty, invalid, draft, userId, imageMap, preview])

  // A pinned scheme of the draft is shown by the scheme of the page itself.
  useEffect(() => {
    if (draft === null) return
    const scheme = pinnedScheme(draft.spec)
    if (scheme === null || scheme === preference) return
    preferenceBefore.current ??= preference
    setPreference(scheme)
  }, [draft, preference, setPreference])

  const restoreScheme = useCallback(() => {
    const back = pinnedScheme(saved) ?? preferenceBefore.current
    preferenceBefore.current = null
    if (back !== null && back !== preference) setPreference(back)
  }, [saved, preference, setPreference])

  // Leaving the page drops the draft: the cabinet is painted with the saved look again.
  const leave = useRef<() => void>(() => {})
  useEffect(() => {
    leave.current = () => {
      preview(null)
      if (draft !== null) restoreScheme()
    }
  })
  useEffect(() => () => leave.current(), [])

  const change = useCallback(
    (next: AppearanceSpec) => {
      setSaveError(null)
      setDraft((previous) => ({
        spec: next,
        from: previous?.from ?? version,
        base: previous?.base ?? saved,
      }))
    },
    [version, saved],
  )

  const discard = useCallback(() => {
    setDraft(null)
    setSaveError(null)
    preview(null)
    restoreScheme()
  }, [preview, restoreScheme])

  const saveMutation = useMutation(trpc.appearance.save.mutationOptions())
  const undoMutation = useMutation(trpc.appearance.save.mutationOptions())

  const save = useCallback(() => {
    if (draft === null || invalid) return
    const before = saved
    const next = draft.spec
    // A version bumped without a change of the look (the agent's permission switched meanwhile)
    // is no conflict; a look changed elsewhere still is.
    const expectedVersion = sameSpec(saved, draft.base) ? version : draft.from
    setSaveError(null)
    saveMutation.mutate(
      { spec: next, expectedVersion },
      {
        onSuccess: ({ version: newVersion }) => {
          commit(newVersion, next)
          preferenceBefore.current = null
          setDraft(null)
          setUndoError(false)
          setUndo({ message: savedMessage, spec: before, version: newVersion, after: next })
        },
        onError: (error) => {
          setSaveError(
            appearanceRefusalOf(error) === 'APPEARANCE_VERSION_CHANGED' ? 'conflict' : 'failed',
          )
        },
      },
    )
  }, [draft, invalid, saved, version, saveMutation, commit, savedMessage])

  const reload = useCallback(() => {
    setDraft(null)
    setSaveError(null)
    preview(null)
    preferenceBefore.current = null
    void current.refetch()
  }, [preview, current])

  const committed = useCallback(
    (
      newVersion: number,
      next: AppearanceSpec,
      message: string,
      before: AppearanceSpec,
      themeId: string | null = null,
    ) => {
      commit(newVersion, next, themeId)
      setDraft(null)
      setSaveError(null)
      preferenceBefore.current = null
      setUndoError(false)
      setUndo({ message, spec: before, version: newVersion, after: next })
    },
    [commit],
  )

  const undoNow = useCallback(() => {
    if (undo === null) return
    const target = undo
    undoMutation.mutate(
      {
        spec: target.spec,
        expectedVersion: sameSpec(saved, target.after) ? version : target.version,
      },
      {
        onSuccess: ({ version: newVersion }) => {
          commit(newVersion, target.spec)
          setUndo(null)
        },
        onError: () => setUndoError(true),
      },
    )
  }, [undo, undoMutation, commit, saved, version])

  return {
    status: current.isPending ? 'pending' : current.isError ? 'error' : 'ready',
    retry: () => void current.refetch(),
    version,
    saved,
    spec,
    resolved,
    agentMayChange: current.data?.agentMayChange ?? true,
    themeId: current.data?.themeId ?? null,
    dirty,
    invalid,
    change,
    discard,
    save,
    saving: saveMutation.isPending,
    saveError,
    reload,
    committed,
    undo,
    undoNow,
    dismissUndo: () => setUndo(null),
    undoing: undoMutation.isPending,
    undoError,
  }
}
