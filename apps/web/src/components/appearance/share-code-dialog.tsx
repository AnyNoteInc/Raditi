'use client'

import Alert from '@mui/material/Alert'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import Dialog from '@mui/material/Dialog'
import DialogActions from '@mui/material/DialogActions'
import DialogContent from '@mui/material/DialogContent'
import DialogTitle from '@mui/material/DialogTitle'
import Stack from '@mui/material/Stack'
import TextField from '@mui/material/TextField'
import Typography from '@mui/material/Typography'
import {
  APPEARANCE_CODE_PREFIX,
  decodeAppearanceCode,
  encodeAppearanceCode,
  type AppearanceCodeResult,
  type AppearanceSpec,
} from '@repo/domain/appearance'
import { useId, useState } from 'react'

import { AppearanceSection } from './appearance-section'

// «Код оформления» (docs/plan/109-appearance.md, §E.2, §E.7, Оф29, stage 109.12): the look as a
// line of text to pass to another person or account. A code read back only opens a draft — the
// client sees it on the whole cabinet and saves it with «Сохранить», never at once. A picture is
// the client's own: it never travels in a code, and a code that names one gets a solid ground.

export const shareCodeText = Object.freeze({
  title: 'Код оформления',
  hint: 'Передайте оформление другому человеку или перенесите его в другой аккаунт.',
  exportOpen: 'Получить код',
  importOpen: 'Ввести код',
  exportTitle: 'Код вашего оформления',
  exportBody: 'Скопируйте код и отправьте его. Чтобы применить, его вставляют в «Ввести код».',
  exportDraft: 'В коде то, что сейчас на экране, вместе с несохранёнными изменениями.',
  exportPicture: 'Своя картинка в код не попадает: вместо неё будет сплошной фон.',
  exportTooLong: 'Оформление не помещается в код. Уберите часть своих настроек и попробуйте снова.',
  code: 'Код',
  copy: 'Скопировать',
  copied: 'Код скопирован',
  copyFailed: 'Не удалось скопировать. Выделите код и скопируйте его сами.',
  importTitle: 'Ввести код оформления',
  importBody: 'Оформление из кода откроется как черновик. Сохраните его, если понравится.',
  importApply: 'Открыть',
  importEmpty: 'Вставьте код оформления',
  close: 'Закрыть',
  cancel: 'Отмена',
  opened: 'Оформление из кода открыто. Сохраните его, если понравится.',
  pictureDropped: 'Своя картинка из кода не переносится: фон стал сплошным.',
  refusals: {
    format: `Это не код оформления. Код начинается с ${APPEARANCE_CODE_PREFIX}`,
    version: 'Этот код из более новой версии Радити. Обновите страницу и попробуйте снова.',
    length: 'Код слишком длинный.',
    invalid: 'В коде ошибка: часть настроек нельзя прочитать. Попросите прислать код ещё раз.',
  } satisfies Record<Extract<AppearanceCodeResult, { ok: false }>['reason'], string>,
})

/** Whether a code names a background picture, which the decoder drops (its result shows solid). */
export function codeNamesPicture(code: string): boolean {
  const text = code.trim()
  if (!text.startsWith(APPEARANCE_CODE_PREFIX)) return false
  try {
    const base64 = text
      .slice(APPEARANCE_CODE_PREFIX.length)
      .replaceAll('-', '+')
      .replaceAll('_', '/')
    const binary = atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, '='))
    const json = new TextDecoder().decode(Uint8Array.from(binary, (char) => char.charCodeAt(0)))
    const value = JSON.parse(json) as { background?: { kind?: unknown } } | null
    return value?.background?.kind === 'image'
  } catch {
    return false
  }
}

/** The export: the code of the spec on screen and a button to copy it. */
export function ShareCodeExportDialog({
  open,
  spec,
  dirty,
  onClose,
}: {
  open: boolean
  spec: AppearanceSpec
  /** The spec on screen is an unsaved draft. */
  dirty: boolean
  onClose: () => void
}) {
  const titleId = useId()
  const [copied, setCopied] = useState<'ok' | 'failed' | null>(null)
  const code = open ? encodeAppearanceCode(spec) : null
  const picture = spec.background?.kind === 'image'

  const copy = async () => {
    if (!code) return
    try {
      await navigator.clipboard.writeText(code)
      setCopied('ok')
    } catch {
      setCopied('failed')
    }
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      aria-labelledby={titleId}
      fullWidth
      maxWidth="sm"
      slotProps={{ transition: { onExited: () => setCopied(null) } }}
    >
      <DialogTitle id={titleId}>{shareCodeText.exportTitle}</DialogTitle>
      <DialogContent>
        {code === null ? (
          <Alert severity="warning">{shareCodeText.exportTooLong}</Alert>
        ) : (
          <Stack spacing={2}>
            <Typography>{shareCodeText.exportBody}</Typography>
            {dirty ? <Typography variant="body2">{shareCodeText.exportDraft}</Typography> : null}
            {picture ? (
              <Typography variant="body2">{shareCodeText.exportPicture}</Typography>
            ) : null}
            <TextField
              label={shareCodeText.code}
              value={code}
              multiline
              minRows={3}
              fullWidth
              slotProps={{
                htmlInput: { readOnly: true, spellCheck: false, onFocus: selectAll },
              }}
              sx={{
                '& textarea': {
                  fontFamily: 'var(--look-font-mono, monospace)',
                  wordBreak: 'break-all',
                },
              }}
            />
            <Box role="status" aria-live="polite">
              {copied === 'ok' ? (
                <Typography variant="body2">{shareCodeText.copied}</Typography>
              ) : copied === 'failed' ? (
                <Typography variant="body2" color="error">
                  {shareCodeText.copyFailed}
                </Typography>
              ) : null}
            </Box>
          </Stack>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} sx={{ minHeight: 44 }}>
          {shareCodeText.close}
        </Button>
        {code !== null ? (
          <Button variant="contained" onClick={() => void copy()} sx={{ minHeight: 44 }}>
            {shareCodeText.copy}
          </Button>
        ) : null}
      </DialogActions>
    </Dialog>
  )
}

function selectAll(event: { currentTarget: { select: () => void } }) {
  event.currentTarget.select()
}

/** The import: a code read back through the schema opens a draft. */
export function ShareCodeImportDialog({
  open,
  onClose,
  onImport,
}: {
  open: boolean
  onClose: () => void
  onImport: (spec: AppearanceSpec, options: { pictureDropped: boolean }) => void
}) {
  const titleId = useId()
  const [text, setText] = useState('')
  const [error, setError] = useState<string | null>(null)

  const apply = () => {
    if (text.trim() === '') {
      setError(shareCodeText.importEmpty)
      return
    }
    const result = decodeAppearanceCode(text)
    if (!result.ok) {
      setError(shareCodeText.refusals[result.reason])
      return
    }
    onImport(result.spec, { pictureDropped: codeNamesPicture(text) })
    onClose()
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      aria-labelledby={titleId}
      fullWidth
      maxWidth="sm"
      slotProps={{
        transition: {
          onExited: () => {
            setText('')
            setError(null)
          },
        },
      }}
    >
      <DialogTitle id={titleId}>{shareCodeText.importTitle}</DialogTitle>
      <DialogContent>
        <Typography sx={{ mb: 2 }}>{shareCodeText.importBody}</Typography>
        <TextField
          label={shareCodeText.code}
          value={text}
          onChange={(event) => {
            setText(event.target.value)
            setError(null)
          }}
          error={error !== null}
          helperText={error ?? undefined}
          multiline
          minRows={3}
          fullWidth
          slotProps={{
            // No maxLength: a cut paste would read as a broken code, not as «Код слишком длинный».
            htmlInput: { spellCheck: false, autoComplete: 'off' },
          }}
          sx={{
            mt: 1,
            '& textarea': {
              fontFamily: 'var(--look-font-mono, monospace)',
              wordBreak: 'break-all',
            },
          }}
        />
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} sx={{ minHeight: 44 }}>
          {shareCodeText.cancel}
        </Button>
        <Button variant="contained" onClick={apply} sx={{ minHeight: 44 }}>
          {shareCodeText.importApply}
        </Button>
      </DialogActions>
    </Dialog>
  )
}

/** The section of the page: both buttons, both dialogs, and what the last import did. */
export function ShareCodeSection({
  spec,
  dirty,
  onImport,
}: {
  spec: AppearanceSpec
  dirty: boolean
  /** Opens the spec as the draft; never saves. */
  onImport: (spec: AppearanceSpec) => void
}) {
  const [open, setOpen] = useState<'export' | 'import' | null>(null)
  const [done, setDone] = useState<{ pictureDropped: boolean } | null>(null)

  return (
    <AppearanceSection title={shareCodeText.title} hint={shareCodeText.hint}>
      <Box>
        <Stack direction="row" spacing={1.5} sx={{ flexWrap: 'wrap', rowGap: 1.5 }}>
          <Button variant="outlined" onClick={() => setOpen('export')} sx={{ minHeight: 44 }}>
            {shareCodeText.exportOpen}
          </Button>
          <Button
            variant="outlined"
            onClick={() => {
              setDone(null)
              setOpen('import')
            }}
            sx={{ minHeight: 44 }}
          >
            {shareCodeText.importOpen}
          </Button>
        </Stack>
        <Box role="status" aria-live="polite" sx={{ mt: done ? 1.5 : 0 }}>
          {done ? (
            <>
              <Typography variant="body2">{shareCodeText.opened}</Typography>
              {done.pictureDropped ? (
                <Typography variant="body2" sx={{ mt: 0.5 }}>
                  {shareCodeText.pictureDropped}
                </Typography>
              ) : null}
            </>
          ) : null}
        </Box>
      </Box>
      <ShareCodeExportDialog
        open={open === 'export'}
        spec={spec}
        dirty={dirty}
        onClose={() => setOpen(null)}
      />
      <ShareCodeImportDialog
        open={open === 'import'}
        onClose={() => setOpen(null)}
        onImport={(next, options) => {
          onImport(next)
          setDone(options)
        }}
      />
    </AppearanceSection>
  )
}
