'use client'

import type { ChatCommandId } from '@repo/domain/chat/chat-commands'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import Divider from '@mui/material/Divider'
import ListItemText from '@mui/material/ListItemText'
import Menu from '@mui/material/Menu'
import MenuItem from '@mui/material/MenuItem'
import Snackbar from '@mui/material/Snackbar'
import type { AppearanceSpec } from '@repo/domain/appearance'
import { useThemePreference } from '@repo/ui/providers'
import type { ThemePreference } from '@repo/ui/theme'
import { useMutation, useQuery } from '@tanstack/react-query'
import { useRouter } from 'next/navigation'
import { Component, useEffect, useRef, useState, type ReactNode, type RefObject } from 'react'

import {
  appearanceErrorText,
  useCommitAppearance,
} from '@/components/appearance/appearance-account'
import { appearanceText } from '@/components/appearance/appearance-texts'
import { useBackdropMotion } from '@/components/appearance/backdrop-motion'
import { offeredPresets, presetName } from '@/components/appearance/preset-tokens'
import {
  pinnedScheme,
  sameSpec,
  specWithPreset,
  withSpecValue,
} from '@/components/appearance/spec-edit'
import { AppIcon } from '@/components/application/app-icon'
import { APPEARANCE_SETTINGS_PATH } from '@/lib/appearance/safe-mode'
import { radius } from '@/lib/look'
import { useTRPC } from '@/trpc/client'

import { CHATS_HREF, newChatHref } from './chat-address'
import { useChatDetails, useChatThinking } from './chat-details'
import { ChatInfoDialog } from './chat-info-dialog'
import { clientCommandText } from './chat-texts'

const PAGE_COMMANDS = [
  'new',
  'sessions',
  'usage',
  'status',
  'context',
  'details',
  'thinking',
  'themes',
] as const
export type PageCommandId = (typeof PAGE_COMMANDS)[number]
export const isPageCommand = (id: ChatCommandId): id is PageCommandId =>
  (PAGE_COMMANDS as readonly ChatCommandId[]).includes(id)

const THEMES = [
  { value: 'light', label: clientCommandText.light },
  { value: 'dark', label: clientCommandText.dark },
  { value: 'system', label: clientCommandText.system },
] as const

function Check({ on }: { on: boolean }) {
  return (
    <Box
      component="span"
      aria-hidden="true"
      sx={{ display: 'flex', visibility: on ? 'visible' : 'hidden' }}
    >
      <AppIcon name="check" size={18} />
    </Box>
  )
}

const itemText = { primary: { sx: { fontSize: '0.875rem' } } }

/** The three schemes; `choose` writes the account's scheme when it is pinned, else the cookie. */
function SchemeItems({
  current,
  choose,
}: {
  current: ThemePreference
  choose: (value: ThemePreference) => void
}) {
  return THEMES.map(({ value, label }) => (
    <MenuItem
      key={value}
      role="menuitemradio"
      aria-checked={value === current}
      selected={value === current}
      onClick={() => choose(value)}
      sx={{ gap: 1.5 }}
    >
      <ListItemText primary={label} slotProps={itemText} />
      <Check on={value === current} />
    </MenuItem>
  ))
}

/** The schemes of this device only: what is left when the account's look cannot be read. */
function DeviceSchemes({ onClose }: { onClose: () => void }) {
  const { preference, setPreference } = useThemePreference()
  return (
    <SchemeItems
      current={preference}
      choose={(value) => {
        onClose()
        setPreference(value)
      }}
    />
  )
}

/**
 * The menu of the account's look (docs/plan/109-appearance.md, §E.7): the schemes, up to six looks
 * (the saved ones first, then the ready ones), the pause of a living background while one moves,
 * «Вернуть оформление Радити» and the way to the settings. A look applied here is saved at once,
 * with «Вернуть как было» after it.
 */
function AccountLooks({ onClose, onJob }: { onClose: () => void; onJob: (job: ThemeJob) => void }) {
  const trpc = useTRPC()
  const router = useRouter()
  const { preference, setPreference } = useThemePreference()
  const motion = useBackdropMotion()
  const current = useQuery(trpc.appearance.current.queryOptions())
  const themes = useQuery(trpc.appearance.themes.list.queryOptions())

  const account = current.data
  const pinned = account ? pinnedScheme(account.spec) : null

  // The menu closes at once; the change is saved by ThemeJobRun, which outlives it.
  const start = (job: Omit<ThemeJob, 'expectedVersion' | 'before'>) => {
    if (!account) return
    onClose()
    onJob({ ...job, expectedVersion: account.version, before: account.spec })
  }
  const saveSpec = (spec: AppearanceSpec, message: string) =>
    start({ kind: 'save', spec, themeId: null, message })

  const looks = [
    ...(themes.data ?? []).map((theme) => ({
      key: `theme:${theme.id}`,
      label: theme.name,
      on: account?.themeId === theme.id,
      apply: () =>
        start({
          kind: 'apply',
          spec: theme.spec,
          themeId: theme.id,
          message: appearanceText.appliedLook(theme.name),
        }),
    })),
    ...offeredPresets()
      .filter((id) => id !== 'raditi')
      .map((id) => ({
        key: `preset:${id}`,
        label: presetName(id),
        on:
          account !== undefined &&
          account.themeId === null &&
          sameSpec(account.spec, specWithPreset(account.spec, id)),
        apply: () => {
          if (account)
            saveSpec(specWithPreset(account.spec, id), appearanceText.appliedLook(presetName(id)))
        },
      })),
  ].slice(0, THEMES_LOOKS)

  return (
    <>
      <SchemeItems
        current={pinned ?? preference}
        choose={(value) => {
          if (account && pinned !== null) {
            saveSpec(withSpecValue(account.spec, 'scheme', value), appearanceText.saved)
            setPreference(value)
          } else {
            onClose()
            setPreference(value)
          }
        }}
      />
      <Divider component="li" />
      {looks.map((look) => (
        <MenuItem
          key={look.key}
          role="menuitemradio"
          aria-checked={look.on}
          selected={look.on}
          disabled={!account}
          onClick={look.apply}
          sx={{ gap: 1.5 }}
        >
          <ListItemText primary={look.label} slotProps={itemText} />
          <Check on={look.on} />
        </MenuItem>
      ))}
      {motion?.running ? (
        <MenuItem
          onClick={() => {
            onClose()
            motion.setPaused(!motion.paused)
          }}
        >
          <ListItemText
            primary={motion.paused ? appearanceText.motionStart : appearanceText.motionStop}
            slotProps={itemText}
          />
        </MenuItem>
      ) : null}
      {account && account.version > 0 && !sameSpec(account.spec, { v: 1 }) ? (
        <MenuItem
          onClick={() => {
            start({
              kind: 'reset',
              spec: { v: 1 },
              themeId: null,
              message: appearanceText.resetDone,
            })
          }}
        >
          <ListItemText primary={appearanceText.backToRaditi} slotProps={itemText} />
        </MenuItem>
      ) : null}
      <MenuItem
        onClick={() => {
          onClose()
          router.push(APPEARANCE_SETTINGS_PATH)
        }}
      >
        <ListItemText primary={appearanceText.configure} slotProps={itemText} />
      </MenuItem>
    </>
  )
}

/** At most this many looks in `/themes` (§E.7). */
const THEMES_LOOKS = 6

/**
 * Keeps the schemes of the device working when the account's part of the menu cannot be drawn
 * (no account's look in this place, a failure of its data): the menu never breaks because of it.
 */
class LooksBoundary extends Component<
  { fallback: ReactNode; children: ReactNode },
  { failed: boolean }
> {
  override state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  override render() {
    return this.state.failed ? this.props.fallback : this.props.children
  }
}

/** The menu of `/themes`: it stands over the field, as the menus of its row do. */
function ThemeMenu({
  anchor,
  onClose,
  onJob,
}: {
  anchor: HTMLElement
  onClose: () => void
  onJob: (job: ThemeJob) => void
}) {
  return (
    <Menu
      anchorEl={anchor}
      open
      onClose={onClose}
      anchorOrigin={{ vertical: 'top', horizontal: 'left' }}
      transformOrigin={{ vertical: 'bottom', horizontal: 'left' }}
      slotProps={{
        paper: { sx: { borderRadius: radius(14), minWidth: 240, mt: -1 } },
        list: { 'aria-label': clientCommandText.themes },
      }}
    >
      <LooksBoundary fallback={<DeviceSchemes onClose={onClose} />}>
        <AccountLooks onClose={onClose} onJob={onJob} />
      </LooksBoundary>
    </Menu>
  )
}

/** A change of the account's look asked from `/themes`. */
type ThemeJob = {
  kind: 'save' | 'apply' | 'reset'
  /** The look after the change. */
  spec: AppearanceSpec
  /** The saved look applied (`apply`). */
  themeId: string | null
  expectedVersion: number
  /** The look before, for «Вернуть как было». */
  before: AppearanceSpec
  message: string
}

/**
 * Saves a change asked from `/themes` and tells how it went, with «Вернуть как было». Mounted by
 * the commands of the page, so it outlives the menu that asked for it.
 */
function ThemeJobRun({ job, onClose }: { job: ThemeJob; onClose: () => void }) {
  const trpc = useTRPC()
  const commit = useCommitAppearance()
  const save = useMutation(trpc.appearance.save.mutationOptions())
  const applySaved = useMutation(trpc.appearance.themes.applySaved.mutationOptions())
  const reset = useMutation(trpc.appearance.reset.mutationOptions())
  const undoSave = useMutation(trpc.appearance.save.mutationOptions())
  const [result, setResult] = useState<{ message: string; version: number | null } | null>(null)
  const started = useRef(false)

  useEffect(() => {
    if (started.current) return
    started.current = true
    const done = ({ version }: { version: number }) => {
      commit(version, job.spec, job.themeId)
      setResult({ message: job.message, version })
    }
    const failed = (error: unknown) =>
      setResult({ message: appearanceErrorText(error, appearanceText.saveFailed), version: null })
    const callbacks = { onSuccess: done, onError: failed }
    if (job.kind === 'apply' && job.themeId !== null)
      applySaved.mutate({ id: job.themeId, expectedVersion: job.expectedVersion }, callbacks)
    else if (job.kind === 'reset') reset.mutate({ expectedVersion: job.expectedVersion }, callbacks)
    else save.mutate({ spec: job.spec, expectedVersion: job.expectedVersion }, callbacks)
  })

  if (result === null) return null
  const undoVersion = result.version
  return (
    <Snackbar
      open
      autoHideDuration={10_000}
      onClose={(_event, reason) => {
        if (reason !== 'clickaway') onClose()
      }}
      message={result.message}
      action={
        undoVersion !== null && !undoSave.isSuccess ? (
          <Button
            color="inherit"
            loading={undoSave.isPending}
            onClick={() =>
              undoSave.mutate(
                { spec: job.before, expectedVersion: undoVersion },
                {
                  onSuccess: ({ version }) => {
                    commit(version, job.before)
                    setResult({ message: appearanceText.undone, version: null })
                  },
                  onError: () => setResult({ message: appearanceText.undoFailed, version: null }),
                },
              )
            }
            sx={{ minHeight: 44 }}
          >
            {appearanceText.undo}
          </Button>
        ) : null
      }
    />
  )
}

/**
 * The commands of the page that need no verdict and work the same on a new chat and in one that
 * goes on: `/new`, `/sessions`, `/usage`, `/status`, `/context` (a window of what the server reads,
 * owner's request of 15.11.2026), `/details`, `/thinking` and `/themes`. `run` returns what a screen reader is told;
 * `menu` stands in the screen that uses it. `/models` and `/export` are the screens' own: they
 * reach what the screen holds. `/help` is the field's.
 */
export function useClientCommands({
  taskId = null,
  anchor,
}: {
  /** The chat `/usage`, `/status` and `/context` tell of; null — a new chat. */
  taskId?: string | null
  /** What the menu of `/themes` stands over. */
  anchor: RefObject<HTMLElement | null>
}): {
  run: (id: PageCommandId) => string | undefined
  menu: ReactNode
} {
  const router = useRouter()
  const { toggle: toggleDetails } = useChatDetails()
  const { thinking, toggle: toggleThinking } = useChatThinking()
  const [themeAnchor, setThemeAnchor] = useState<HTMLElement | null>(null)
  const [themeJob, setThemeJob] = useState<{ key: number; job: ThemeJob } | null>(null)
  const [info, setInfo] = useState<'usage' | 'status' | 'context' | null>(null)

  function run(id: PageCommandId): string | undefined {
    switch (id) {
      case 'new':
        router.push(newChatHref())
        return undefined
      case 'sessions':
        router.push(CHATS_HREF)
        return undefined
      case 'details':
        if (toggleDetails()) return clientCommandText.detailsShown
        return thinking ? clientCommandText.detailsHeldOpen : clientCommandText.detailsHidden
      case 'thinking':
        return toggleThinking() ? clientCommandText.thinkingShown : clientCommandText.thinkingHidden
      case 'themes':
        setThemeAnchor(anchor.current)
        return undefined
      case 'usage':
      case 'status':
      case 'context':
        setInfo(id)
        return undefined
    }
  }

  return {
    run,
    menu: (
      <>
        {themeAnchor === null ? null : (
          <ThemeMenu
            anchor={themeAnchor}
            onClose={() => setThemeAnchor(null)}
            onJob={(job) => setThemeJob((previous) => ({ key: (previous?.key ?? 0) + 1, job }))}
          />
        )}
        {themeJob === null ? null : (
          <LooksBoundary fallback={null}>
            <ThemeJobRun key={themeJob.key} job={themeJob.job} onClose={() => setThemeJob(null)} />
          </LooksBoundary>
        )}
        {info === null ? null : (
          <ChatInfoDialog kind={info} taskId={taskId} onClose={() => setInfo(null)} />
        )}
      </>
    ),
  }
}
