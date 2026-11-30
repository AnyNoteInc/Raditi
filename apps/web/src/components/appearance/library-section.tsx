'use client'

import Alert from '@mui/material/Alert'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import Dialog from '@mui/material/Dialog'
import DialogActions from '@mui/material/DialogActions'
import DialogContent from '@mui/material/DialogContent'
import DialogTitle from '@mui/material/DialogTitle'
import IconButton from '@mui/material/IconButton'
import Menu from '@mui/material/Menu'
import MenuItem from '@mui/material/MenuItem'
import Stack from '@mui/material/Stack'
import TextField from '@mui/material/TextField'
import Typography from '@mui/material/Typography'
import { appearanceLimits, type AppearanceSpec } from '@repo/domain/appearance'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'

import { AppIcon } from '@/components/application/app-icon'
import { useTRPC } from '@/trpc/client'

import { appearanceErrorText } from './appearance-account'
import { AppearanceSection } from './appearance-section'
import { appearanceText } from './appearance-texts'

type Theme = { id: string; name: string; spec: AppearanceSpec; updatedAt: string }

/** The name the client typed, or what is wrong with it. */
export function themeNameProblem(name: string): string | null {
  const trimmed = name.trim()
  if (trimmed.length === 0) return appearanceText.nameRequired
  if (trimmed.length > appearanceLimits.themeNameChars)
    return appearanceText.nameTooLong(appearanceLimits.themeNameChars)
  return null
}

function NameDialog({
  title,
  initial,
  pending,
  error,
  onSubmit,
  onClose,
}: {
  title: string
  initial: string
  pending: boolean
  error: string | null
  onSubmit: (name: string) => void
  onClose: () => void
}) {
  const [name, setName] = useState(initial)
  const [touched, setTouched] = useState(false)
  const problem = touched ? themeNameProblem(name) : null

  const submit = (event: FormEvent) => {
    event.preventDefault()
    setTouched(true)
    if (themeNameProblem(name) === null) onSubmit(name.trim())
  }

  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="xs">
      <form onSubmit={submit} noValidate>
        <DialogTitle>{title}</DialogTitle>
        <DialogContent>
          <TextField
            autoFocus
            fullWidth
            label={appearanceText.name}
            value={name}
            error={problem !== null}
            helperText={problem ?? undefined}
            onChange={(event) => setName(event.target.value)}
            slotProps={{ htmlInput: { maxLength: appearanceLimits.themeNameChars + 10 } }}
            sx={{ mt: 1 }}
          />
          {error ? (
            <Alert severity="error" sx={{ mt: 2 }}>
              {error}
            </Alert>
          ) : null}
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose} sx={{ minHeight: 44 }}>
            {appearanceText.cancel}
          </Button>
          <Button type="submit" variant="contained" loading={pending} sx={{ minHeight: 44 }}>
            {appearanceText.save}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  )
}

/**
 * «Мои оформления» (docs/plan/109-appearance.md, §E.6, §E.7): up to 24 saved looks. «Сохранить
 * как…» keeps what is on screen, draft included; «Применить» makes one the account's look, with
 * «Вернуть как было» after it.
 */
export function LibrarySection({
  spec,
  version,
  themeId,
  onApplied,
}: {
  /** What «Сохранить как…» keeps: the look on screen. */
  spec: AppearanceSpec
  version: number
  themeId: string | null
  onApplied: (version: number, theme: Theme) => void
}) {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const list = useQuery(trpc.appearance.themes.list.queryOptions())
  const listKey = trpc.appearance.themes.list.queryKey()
  const refresh = () => void queryClient.invalidateQueries({ queryKey: listKey })

  const [dialog, setDialog] = useState<
    { kind: 'save' } | { kind: 'rename'; theme: Theme } | { kind: 'remove'; theme: Theme } | null
  >(null)
  const [menu, setMenu] = useState<{ anchor: HTMLElement; theme: Theme } | null>(null)

  const saveTheme = useMutation(trpc.appearance.themes.save.mutationOptions({ onSuccess: refresh }))
  const renameTheme = useMutation(
    trpc.appearance.themes.rename.mutationOptions({ onSuccess: refresh }),
  )
  const removeTheme = useMutation(
    trpc.appearance.themes.remove.mutationOptions({ onSuccess: refresh }),
  )
  const applyTheme = useMutation(trpc.appearance.themes.applySaved.mutationOptions())

  const themes = list.data ?? []
  const full = themes.length >= appearanceLimits.themes
  const close = () => {
    setDialog(null)
    saveTheme.reset()
    renameTheme.reset()
    removeTheme.reset()
  }

  return (
    <AppearanceSection title={appearanceText.library} hint={appearanceText.libraryHint}>
      {list.isError ? (
        <Alert
          severity="error"
          action={
            <Button color="inherit" onClick={() => void list.refetch()}>
              {appearanceText.retry}
            </Button>
          }
        >
          {appearanceText.loadFailed}
        </Alert>
      ) : list.isPending ? null : themes.length === 0 ? (
        <Typography color="text.secondary">{appearanceText.libraryEmpty}</Typography>
      ) : (
        <Stack component="ul" spacing={1} sx={{ listStyle: 'none', p: 0, m: 0 }}>
          {themes.map((theme) => (
            <Stack
              component="li"
              key={theme.id}
              direction="row"
              spacing={1}
              sx={{ alignItems: 'center', minWidth: 0 }}
            >
              <Typography sx={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere', fontWeight: 500 }}>
                {theme.name}
                {theme.id === themeId ? (
                  <Typography component="span" color="text.secondary" sx={{ fontSize: '0.875rem' }}>
                    {` · ${appearanceText.applied}`}
                  </Typography>
                ) : null}
              </Typography>
              <Button
                variant="outlined"
                aria-label={`${appearanceText.apply} «${theme.name}»`}
                loading={applyTheme.isPending && applyTheme.variables?.id === theme.id}
                onClick={() =>
                  applyTheme.mutate(
                    { id: theme.id, expectedVersion: version },
                    { onSuccess: (result) => onApplied(result.version, theme) },
                  )
                }
                sx={{ minHeight: 44, flexShrink: 0 }}
              >
                {appearanceText.apply}
              </Button>
              <IconButton
                aria-label={appearanceText.more(theme.name)}
                aria-haspopup="menu"
                onClick={(event) => setMenu({ anchor: event.currentTarget, theme })}
                sx={{ width: 44, height: 44 }}
              >
                <AppIcon name="more" />
              </IconButton>
            </Stack>
          ))}
        </Stack>
      )}
      {applyTheme.isError ? (
        <Alert severity="error">
          {appearanceErrorText(applyTheme.error, appearanceText.saveFailed)}
        </Alert>
      ) : null}
      <Box>
        <Button
          variant="outlined"
          disabled={full || list.isPending}
          onClick={() => setDialog({ kind: 'save' })}
          sx={{ minHeight: 44 }}
        >
          {appearanceText.saveAs}
        </Button>
        {full ? (
          <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
            {appearanceText.themesLimit(appearanceLimits.themes)}
          </Typography>
        ) : null}
        {/* Stage 109.12 puts the code of a look here: <ShareCodeDialog /> from './share-code-dialog'. */}
      </Box>

      <Menu anchorEl={menu?.anchor} open={menu !== null} onClose={() => setMenu(null)}>
        <MenuItem
          sx={{ minHeight: 44 }}
          onClick={() => {
            if (menu) setDialog({ kind: 'rename', theme: menu.theme })
            setMenu(null)
          }}
        >
          {appearanceText.rename}
        </MenuItem>
        <MenuItem
          sx={{ minHeight: 44 }}
          onClick={() => {
            if (menu) setDialog({ kind: 'remove', theme: menu.theme })
            setMenu(null)
          }}
        >
          {appearanceText.remove}
        </MenuItem>
      </Menu>

      {dialog?.kind === 'save' ? (
        <NameDialog
          title={appearanceText.saveAsTitle}
          initial=""
          pending={saveTheme.isPending}
          error={
            saveTheme.isError
              ? appearanceErrorText(saveTheme.error, appearanceText.saveFailed)
              : null
          }
          onClose={close}
          onSubmit={(name) => saveTheme.mutate({ name, spec }, { onSuccess: close })}
        />
      ) : null}
      {dialog?.kind === 'rename' ? (
        <NameDialog
          title={appearanceText.renameTitle}
          initial={dialog.theme.name}
          pending={renameTheme.isPending}
          error={
            renameTheme.isError
              ? appearanceErrorText(renameTheme.error, appearanceText.saveFailed)
              : null
          }
          onClose={close}
          onSubmit={(name) =>
            renameTheme.mutate({ id: dialog.theme.id, name }, { onSuccess: close })
          }
        />
      ) : null}
      {dialog?.kind === 'remove' ? (
        <Dialog open onClose={close} fullWidth maxWidth="xs">
          <DialogTitle>{appearanceText.removeTitle(dialog.theme.name)}</DialogTitle>
          <DialogContent>
            <Typography>{appearanceText.removeBody}</Typography>
            {removeTheme.isError ? (
              <Alert severity="error" sx={{ mt: 2 }}>
                {appearanceErrorText(removeTheme.error, appearanceText.saveFailed)}
              </Alert>
            ) : null}
          </DialogContent>
          <DialogActions>
            <Button onClick={close} sx={{ minHeight: 44 }}>
              {appearanceText.cancel}
            </Button>
            <Button
              color="error"
              variant="contained"
              loading={removeTheme.isPending}
              onClick={() => removeTheme.mutate({ id: dialog.theme.id }, { onSuccess: close })}
              sx={{ minHeight: 44 }}
            >
              {appearanceText.remove}
            </Button>
          </DialogActions>
        </Dialog>
      ) : null}
    </AppearanceSection>
  )
}
