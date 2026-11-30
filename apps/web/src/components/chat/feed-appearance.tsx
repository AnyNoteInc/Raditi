'use client'

import {
  resolveAppearance,
  resolvedAppearanceSchema,
  type AppearanceSpec,
  type FeedAppearanceChangePayload,
} from '@repo/domain/appearance'
import {
  appearanceChangeLabel,
  feedAppearanceChangeText,
} from '@repo/domain/tasks/client-feed-labels'
import Alert from '@mui/material/Alert'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import Typography from '@mui/material/Typography'
import { LockedSurface } from '@repo/ui/components'
import { useAppearance } from '@repo/ui/providers'
import type { AppThemeTokens } from '@repo/ui/theme'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import Link from 'next/link'
import { createContext, useContext, useEffect, useRef, useState, useSyncExternalStore } from 'react'

import { ConfirmDialog } from '@/components/billing/confirm-dialog'
import { APPEARANCE_SETTINGS_PATH } from '@/lib/appearance/safe-mode'
import { toThemeTokens } from '@/lib/appearance/to-theme-tokens'
import { radius } from '@/lib/look'
import { useTRPC } from '@/trpc/client'

import { callErrorCode, callErrorText } from './call-error'

// The card of a change of the cabinet's look by the agent (docs/plan/109-appearance.md, §C.4,
// Оф22, Оф23). It is locked (`LockedSurface`): a look can never hide its own undo. Every word is
// the platform's, built from the enums of the row (`appearanceChangeLabel`) — never the agent's.
// The state is read again from the change itself (`appearance.changes`, one request for every
// card of the chat); the service answers only for the user's own changes, so only the author of
// the chat — whose look it is — sees the buttons.

export const appearanceCardText = Object.freeze({
  revert: 'Вернуть как было',
  configure: 'Настроить',
  look: 'Посмотреть',
  apply: 'Применить',
  decline: 'Не нужно',
  cancel: 'Отменить',
  keep: 'Не возвращать',
  adjusted: 'Некоторые цвета мы чуть изменили, чтобы текст читался.',
  notAsked: 'В сообщении не было просьбы изменить оформление, поэтому решение за вами.',
  accepted: 'Оформление применено.',
  reverted: 'Оформление возвращено как было.',
  declined: 'Предложение отклонено.',
  forceTitle: 'Вернуть как было?',
  forceQuestion: 'После этого оформление меняли ещё раз. Вернуть как было до изменения агента?',
  previewBar: 'Так будет выглядеть кабинет',
  previewRegion: 'Предпросмотр оформления',
  before: 'Было',
  after: 'Стало',
  failed: 'Не получилось. Попробуйте ещё раз.',
})

/**
 * The changes of the look the rows of the chat name (`feed.appearance_change`): the cards read
 * them in one request. The newest 50 — what the service reads at once.
 */
export const AppearanceChangeIds = createContext<readonly string[]>([])

const CHANGES_READ = 50

/** The changes a `feed.appearance_change` row of these rows names, in their order. */
export function appearanceChangeIdsOf(
  rows: readonly { type: string; changeId?: unknown }[],
): string[] {
  const ids: string[] = []
  for (const row of rows)
    if (
      row.type === 'feed.appearance_change' &&
      typeof row.changeId === 'string' &&
      !ids.includes(row.changeId)
    )
      ids.push(row.changeId)
  return ids.slice(-CHANGES_READ)
}

type Swatches = { light: readonly string[]; dark: readonly string[] }

/** Background, surface, accent and text of both schemes: the strip of the card. */
function swatchesOf(tokens: AppThemeTokens): Swatches {
  const four = (scheme: AppThemeTokens['light']) => [
    scheme.background,
    scheme.surface,
    scheme.accent,
    scheme.text,
  ]
  return { light: four(tokens.light), dark: four(tokens.dark) }
}

/** Where the cabinet reads the user's picture: only an address of two uuids is taken (И1). */
const IMAGE_SRC =
  /^\/api\/appearance\/images\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.webp$/

type Images = ReadonlyMap<string, { swatches: string[]; average: string; url: string }>

/** The tokens of a proposed look, or null when its resolved form does not pass the schema. */
export function proposalTokensOf(spec: AppearanceSpec, images: Images): AppThemeTokens | null {
  try {
    const parsed = resolvedAppearanceSchema.safeParse(resolveAppearance(spec, { images }))
    if (!parsed.success) return null
    return toThemeTokens(parsed.data, {
      imageSrc: (imageId) => {
        const url = images.get(imageId)?.url
        return url !== undefined && IMAGE_SRC.test(url) ? url : null
      },
    })
  } catch {
    return null
  }
}

function Strip({ colours }: { colours: readonly string[] }) {
  return (
    <Box sx={{ display: 'flex', gap: 0.5 }}>
      {colours.map((colour, index) => (
        <Box
          key={index}
          data-swatch={colour}
          sx={{
            width: 20,
            height: 20,
            borderRadius: radius(6),
            border: 1,
            borderColor: 'divider',
            bgcolor: colour,
          }}
        />
      ))}
    </Box>
  )
}

/** «было → стало» in the scheme the cabinet shows now: both are drawn, CSS picks one. */
function SwatchStrip({ before, after }: { before: Swatches | null; after: Swatches }) {
  const row = (scheme: 'light' | 'dark') => (
    <Box
      data-swatches={scheme}
      // The sentence of the card says in words what changed: the colours and their captions are
      // not read out (and the row of the other scheme is only hidden by CSS).
      aria-hidden
      sx={[
        { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 1 },
        (theme) =>
          scheme === 'light'
            ? theme.applyStyles('dark', { display: 'none' })
            : { display: 'none', ...theme.applyStyles('dark', { display: 'flex' }) },
      ]}
    >
      {before ? (
        <>
          <Typography variant="caption" color="text.secondary">
            {appearanceCardText.before}
          </Typography>
          <Strip colours={before[scheme]} />
          <Typography variant="caption" color="text.secondary">
            →
          </Typography>
          <Typography variant="caption" color="text.secondary">
            {appearanceCardText.after}
          </Typography>
        </>
      ) : null}
      <Strip colours={after[scheme]} />
    </Box>
  )
  return (
    <>
      {row('light')}
      {row('dark')}
    </>
  )
}

/**
 * Which card's draft is painted now, and the look saved before the first draft («было»). One for
 * the whole cabinet: «Посмотреть» on a second card takes the draft over, so only one preview bar
 * is ever shown and «было» stays the saved look, not the other card's draft.
 */
type PreviewOwner = { changeId: string; before: AppThemeTokens } | null
let previewOwner: PreviewOwner = null
const previewOwnerListeners = new Set<() => void>()
function setPreviewOwner(next: PreviewOwner) {
  previewOwner = next
  for (const listener of previewOwnerListeners) listener()
}
function subscribePreviewOwner(listener: () => void) {
  previewOwnerListeners.add(listener)
  return () => {
    previewOwnerListeners.delete(listener)
  }
}
const readPreviewOwner = () => previewOwner
const noPreviewOwner = () => null

/** Every button of the card and its bar is a 44 px target, as the feed's other buttons. */
const tap = { minHeight: 44 } as const

type CardState =
  | 'applied'
  | 'applied_since'
  | 'proposed'
  | 'accepted'
  | 'reverted'
  | 'declined'
  | 'left'
  | 'payload'

/** A `feed.appearance_change` row as the feed reads it. */
export type AppearanceChangeRow = Omit<FeedAppearanceChangePayload, 'v'>

export function FeedAppearanceChange({ row }: { row: AppearanceChangeRow }) {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const ids = useContext(AppearanceChangeIds)
  const read = ids.includes(row.changeId) ? ids : [row.changeId]
  const changes = useQuery(trpc.appearance.changes.queryOptions({ ids: [...read] }))
  const view = changes.data?.find((change) => change.id === row.changeId) ?? null
  const { tokens: painted, preview, previewing } = useAppearance()

  const applyProposal = useMutation(trpc.appearance.applyProposal.mutationOptions())
  const decline = useMutation(trpc.appearance.decline.mutationOptions())
  const revert = useMutation(trpc.appearance.revert.mutationOptions())
  const busy = applyProposal.isPending || decline.isPending || revert.isPending

  const owner = useSyncExternalStore(subscribePreviewOwner, readPreviewOwner, noPreviewOwner)
  const looking = owner?.changeId === row.changeId
  const [asking, setAsking] = useState(false)
  // Where the keyboard goes when a button it stands on leaves (WCAG 2.4.3): «Посмотреть» takes it
  // to «Применить» of the bar, «Отменить» of the bar back to «Посмотреть», a decision to the card.
  const card = useRef<HTMLDivElement>(null)
  const lookButton = useRef<HTMLButtonElement>(null)
  const barApply = useRef<HTMLButtonElement>(null)
  const focusBar = useRef(false)
  const [error, setError] = useState<string | null>(null)

  const proposedSpec = view?.status === 'proposed' ? view.preview : null
  const wantsImages = proposedSpec?.background?.kind === 'image'
  const images = useQuery({
    ...trpc.appearance.images.list.queryOptions(),
    enabled: wantsImages,
  })
  const proposalTokens =
    proposedSpec && (!wantsImages || images.isSuccess || images.isError)
      ? proposalTokensOf(
          proposedSpec,
          new Map((images.data ?? []).map((image) => [image.id, image])),
        )
      : null

  // The draft of this card is never left painted: not after the card leaves the screen, nor after
  // the proposal is decided elsewhere.
  const stillProposed = view === null || view.status === 'proposed'
  const lookingNow = looking && previewing && stillProposed
  const previewRef = useRef(preview)
  useEffect(() => {
    previewRef.current = preview
  })
  useEffect(
    () => () => {
      if (previewOwner?.changeId !== row.changeId) return
      setPreviewOwner(null)
      previewRef.current(null)
    },
    [row.changeId],
  )
  // The bar has just come for «Посмотреть» of this card: the keyboard moves into it, and a screen
  // reader names the region the cabinet now shows a draft in.
  useEffect(() => {
    if (!lookingNow || !focusBar.current) return
    focusBar.current = false
    barApply.current?.focus()
  }, [lookingNow])
  // Decided elsewhere (another tab, «Оформление»): the draft goes.
  useEffect(() => {
    if (!looking || stillProposed) return
    setPreviewOwner(null)
    if (previewing) preview(null)
  }, [looking, previewing, stillProposed, preview])

  const state: CardState =
    view === null
      ? 'payload'
      : view.status === 'applied'
        ? view.current
          ? 'applied'
          : 'applied_since'
        : view.status === 'proposed' ||
            view.status === 'accepted' ||
            view.status === 'reverted' ||
            view.status === 'declined' ||
            view.status === 'left'
          ? view.status
          : 'payload'

  function refresh() {
    void queryClient.invalidateQueries({ queryKey: trpc.appearance.changes.pathKey() })
    void queryClient.invalidateQueries({ queryKey: trpc.appearance.current.queryKey() })
  }

  async function run(action: () => Promise<unknown>, onRefusal?: (code: string | null) => boolean) {
    setError(null)
    try {
      await action()
    } catch (failure) {
      if (!onRefusal?.(callErrorCode(failure)))
        setError(callErrorText(failure, appearanceCardText.failed))
    }
    refresh()
  }

  function stopLooking() {
    if (!looking) return
    setPreviewOwner(null)
    if (previewing) preview(null)
  }

  const cancelLooking = () => {
    stopLooking()
    lookButton.current?.focus()
  }
  const accept = () => {
    stopLooking()
    card.current?.focus()
    void run(() => applyProposal.mutateAsync({ changeId: row.changeId }))
  }
  const refuse = () => {
    stopLooking()
    card.current?.focus()
    void run(() => decline.mutateAsync({ changeId: row.changeId }))
  }
  const undo = (force: boolean) =>
    void run(
      async () => {
        await revert.mutateAsync({ changeId: row.changeId, ...(force ? { force: true } : {}) })
        setAsking(false)
      },
      (code) => {
        if (code !== 'APPEARANCE_CHANGED_SINCE' || force) return false
        setAsking(true)
        return true
      },
    )
  const askOrUndo = () => {
    if (state === 'applied_since' || (state === 'accepted' && view?.current === false)) {
      setError(null)
      setAsking(true)
    } else undo(false)
  }
  const look = () => {
    if (!proposalTokens) return
    const saved = previewing && owner ? owner.before : painted
    // Already shown: straight to its bar; else once the bar has come.
    if (lookingNow) barApply.current?.focus()
    else focusBar.current = true
    setPreviewOwner({ changeId: row.changeId, before: saved })
    preview(proposalTokens)
  }

  const label = appearanceChangeLabel(row)
  const tail = label === '' ? '.' : `: ${label}.`
  const text =
    state === 'payload'
      ? feedAppearanceChangeText(row)
      : state === 'applied' || state === 'applied_since'
        ? `Оформление кабинета изменено${tail}`
        : state === 'proposed'
          ? `Агент предлагает новое оформление кабинета${tail}`
          : state === 'accepted'
            ? appearanceCardText.accepted
            : state === 'reverted'
              ? appearanceCardText.reverted
              : state === 'declined'
                ? appearanceCardText.declined
                : feedAppearanceChangeText({
                    ...row,
                    outcome: 'left',
                    reason: view?.reason ?? row.reason,
                  })

  const changed = state === 'applied' || state === 'applied_since' || state === 'proposed'
  const after: Swatches | null =
    state === 'proposed' ? (proposalTokens ? swatchesOf(proposalTokens) : null) : row.swatches
  const before: Swatches | null =
    state === 'proposed' ? swatchesOf(previewing && owner ? owner.before : painted) : null
  const leftReason = state === 'left' ? (view?.reason ?? null) : null

  const settings = (
    <Button size="small" sx={tap} color="inherit" component={Link} href={APPEARANCE_SETTINGS_PATH}>
      {appearanceCardText.configure}
    </Button>
  )
  const buttons =
    state === 'applied' ? (
      <>
        <Button size="small" sx={tap} variant="outlined" disabled={busy} onClick={askOrUndo}>
          {appearanceCardText.revert}
        </Button>
        {settings}
      </>
    ) : state === 'applied_since' || state === 'accepted' ? (
      <Button size="small" sx={tap} variant="outlined" disabled={busy} onClick={askOrUndo}>
        {appearanceCardText.revert}
      </Button>
    ) : state === 'proposed' ? (
      <>
        {proposalTokens ? (
          // Not disabled while its draft is shown: a button that turns itself off drops the
          // keyboard focus to the page; a second press paints the same draft again.
          <Button
            ref={lookButton}
            size="small"
            sx={tap}
            color="inherit"
            disabled={busy}
            onClick={look}
          >
            {appearanceCardText.look}
          </Button>
        ) : null}
        <Button size="small" sx={tap} variant="contained" disabled={busy} onClick={accept}>
          {appearanceCardText.apply}
        </Button>
        <Button size="small" sx={tap} color="inherit" disabled={busy} onClick={refuse}>
          {appearanceCardText.decline}
        </Button>
      </>
    ) : state === 'left' && leftReason === 'off' ? (
      settings
    ) : null

  return (
    <LockedSurface
      ref={card}
      // Takes the keyboard when a decision takes the buttons it stood on away.
      tabIndex={-1}
      data-feed-appearance={state === 'payload' ? row.outcome : state}
      sx={{
        '&:focus:not(:focus-visible)': { outline: 'none' },
        display: 'flex',
        flexDirection: 'column',
        gap: 1,
        border: 1,
        borderColor: 'divider',
        borderRadius: radius(12),
        p: 1.5,
      }}
    >
      <Typography
        variant="body2"
        sx={{ fontWeight: changed ? 600 : 400, overflowWrap: 'anywhere' }}
      >
        {text}
      </Typography>
      {state === 'proposed' && (view?.reason ?? row.reason) === 'not_asked' ? (
        <Typography variant="body2" color="text.secondary">
          {appearanceCardText.notAsked}
        </Typography>
      ) : null}
      {changed && after ? <SwatchStrip before={before} after={after} /> : null}
      {(state === 'applied' || state === 'applied_since' || state === 'payload') &&
      row.outcome === 'applied' &&
      row.adjusted > 0 ? (
        <Typography variant="body2" color="text.secondary">
          {appearanceCardText.adjusted}
        </Typography>
      ) : null}
      {error && !asking ? (
        <Alert severity="error" role="alert">
          {error}
        </Alert>
      ) : null}
      {buttons ? <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1 }}>{buttons}</Box> : null}

      {lookingNow ? (
        <LockedSurface
          role="region"
          aria-label={appearanceCardText.previewRegion}
          data-appearance-preview-bar=""
          sx={{
            position: 'fixed',
            left: 16,
            right: 16,
            bottom: 16,
            zIndex: 'snackbar',
            mx: 'auto',
            maxWidth: 560,
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            gap: 1,
            p: 1.5,
            bgcolor: 'var(--mui-palette-background-paper)',
            border: 1,
            borderColor: 'divider',
            borderRadius: radius(12),
            boxShadow: 6,
          }}
        >
          <Typography variant="body2" sx={{ flex: '1 1 auto', fontWeight: 600 }}>
            {appearanceCardText.previewBar}
          </Typography>
          <Button
            ref={barApply}
            size="small"
            sx={tap}
            variant="contained"
            disabled={busy}
            onClick={accept}
          >
            {appearanceCardText.apply}
          </Button>
          <Button size="small" sx={tap} color="inherit" disabled={busy} onClick={cancelLooking}>
            {appearanceCardText.cancel}
          </Button>
        </LockedSurface>
      ) : null}

      <ConfirmDialog
        open={asking}
        onClose={() => {
          setAsking(false)
          setError(null)
        }}
        title={appearanceCardText.forceTitle}
        busy={revert.isPending}
        error={asking ? error : null}
        keepLabel={appearanceCardText.keep}
        confirmLabel={appearanceCardText.revert}
        onConfirm={() => undo(true)}
      >
        <Typography variant="body2" sx={{ mt: 1 }}>
          {appearanceCardText.forceQuestion}
        </Typography>
      </ConfirmDialog>
    </LockedSurface>
  )
}
