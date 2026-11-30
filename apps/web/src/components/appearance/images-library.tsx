'use client'

import Alert from '@mui/material/Alert'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import Dialog from '@mui/material/Dialog'
import DialogActions from '@mui/material/DialogActions'
import DialogContent from '@mui/material/DialogContent'
import DialogTitle from '@mui/material/DialogTitle'
import LinearProgress from '@mui/material/LinearProgress'
import Stack from '@mui/material/Stack'
import Typography from '@mui/material/Typography'
import { appearanceLimits } from '@repo/domain/appearance'
import { HEX_PATTERN, IMAGE_SRC_PATTERN } from '@repo/ui/backdrop'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useId, useRef, useState, type ChangeEvent } from 'react'
import { z } from 'zod'

import { radius } from '@/lib/look'
import { useTRPC } from '@/trpc/client'

import { appearanceErrorText } from './appearance-account'
import { AppearanceSection, type SectionProps } from './appearance-section'
import { appearanceText } from './appearance-texts'
import {
  effectiveBackground,
  swatchesGiveColours,
  withBackgroundImage,
  withColoursFromSwatches,
  withoutImage,
} from './background-edit'

// «Картинки для фона» (docs/plan/109-appearance.md, §B.2, §C.8, §E.8): the client's own pictures.
// An upload goes to `POST /api/appearance/images` (the route checks everything again and answers a
// refusal in Russian), a picture becomes the draft's background, «Подобрать цвета по картинке»
// puts the seeds of its stored palette into the draft's colours. Removing acts at once.

export const imagesText = Object.freeze({
  title: 'Картинки для фона',
  hint: 'Ваши фото для фона кабинета. Их видите только вы.',
  upload: 'Загрузить картинку',
  uploading: 'Загружаем картинку…',
  formats: 'JPEG, PNG или WebP, до 10 МБ.',
  count: (count: number, max: number) => `Загружено ${count} из ${max}.`,
  limit: (max: number) =>
    `Можно загрузить до ${max} картинок. Удалите ненужную, чтобы добавить новую.`,
  empty: 'Пока нет картинок.',
  picture: (index: number) => `Картинка ${index}`,
  choose: 'Поставить на фон',
  chosen: 'На фоне',
  colours: 'Подобрать цвета по картинке',
  coloursDone: 'Цвета подобраны по картинке. Сохраните, если нравится.',
  remove: 'Удалить',
  removeTitle: 'Удалить картинку?',
  removeBody: 'Если она стоит на фоне, фон станет сплошным.',
  removeFailed: 'Не удалось удалить картинку. Попробуйте ещё раз.',
  cancel: 'Отмена',
  tooLarge: 'Картинка должна быть не больше 10 МБ.',
  wrongType: 'Подходят картинки в форматах JPEG, PNG и WebP.',
  offline: 'Не удалось отправить картинку. Проверьте подключение и попробуйте ещё раз.',
  failed: 'Не удалось сохранить картинку. Попробуйте ещё раз.',
})

/** What the route takes (§E.8); the route checks the bytes again. */
const UPLOAD_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const
const MAX_UPLOAD_BYTES = 10 * 1024 * 1024
export const APPEARANCE_IMAGES_PATH = '/api/appearance/images'

/** A picture as the route and `appearance.images.list` answer it. */
export type AppearanceImageRow = {
  id: string
  url: string
  width: number
  height: number
  swatches: string[]
  average: string
  createdAt: string
}

/** The route's answer to an upload, checked like any input before it reaches the page (И1). */
const uploadedRowSchema = z.object({
  id: z.uuid(),
  url: z.string().regex(IMAGE_SRC_PATTERN),
  width: z.number().int(),
  height: z.number().int(),
  swatches: z.array(z.string()),
  average: z.string().regex(HEX_PATTERN),
  createdAt: z.string(),
})

export class ImageUploadFailure extends Error {}

export type UploadImage = (
  file: File,
  options: { onProgress: (fraction: number) => void; signal: AbortSignal },
) => Promise<AppearanceImageRow>

/** Why a file would be refused before it is sent, or null. */
export function localImageRefusal(file: { type: string; size: number }): string | null {
  if (!(UPLOAD_TYPES as readonly string[]).includes(file.type)) return imagesText.wrongType
  if (file.size > MAX_UPLOAD_BYTES) return imagesText.tooLarge
  return null
}

function messageOf(request: XMLHttpRequest): string {
  try {
    const body = JSON.parse(request.responseText) as { message?: unknown }
    if (typeof body.message === 'string' && body.message.trim() !== '') return body.message
  } catch {
    // Not the route's answer: a proxy or the network.
  }
  return request.status === 0 ? imagesText.offline : imagesText.failed
}

/** One multipart POST with its progress: an XMLHttpRequest, as only it reports an upload's. */
export const uploadAppearanceImageFile: UploadImage = (file, { onProgress, signal }) =>
  new Promise((resolve, reject) => {
    const request = new XMLHttpRequest()
    request.open('POST', APPEARANCE_IMAGES_PATH)
    request.responseType = 'text'
    request.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) onProgress(event.loaded / event.total)
    }
    request.onload = () => {
      if (request.status === 201) {
        try {
          resolve(uploadedRowSchema.parse(JSON.parse(request.responseText)))
        } catch {
          reject(new ImageUploadFailure(imagesText.failed))
        }
      } else reject(new ImageUploadFailure(messageOf(request)))
    }
    request.onerror = () => reject(new ImageUploadFailure(imagesText.offline))
    request.onabort = () => reject(new DOMException('The upload was cancelled', 'AbortError'))
    signal.addEventListener('abort', () => request.abort(), { once: true })
    const form = new FormData()
    form.append('file', file)
    request.send(form)
  })

export function ImagesLibrary({
  spec,
  onChange,
  upload = uploadAppearanceImageFile,
}: SectionProps & { upload?: UploadImage }) {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const listKey = trpc.appearance.images.list.queryKey()
  const images = useQuery(trpc.appearance.images.list.queryOptions())
  const remove = useMutation(trpc.appearance.images.remove.mutationOptions())
  const input = useRef<HTMLInputElement>(null)
  const hintId = useId()
  const [progress, setProgress] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [status, setStatus] = useState<string | null>(null)
  const [removing, setRemoving] = useState<AppearanceImageRow | null>(null)
  // An upload takes seconds: its result lands on the draft as it is then, not as it was at the
  // start, so changes made meanwhile are kept.
  const latest = useRef(spec)
  useEffect(() => {
    latest.current = spec
  })
  // Leaving the page cancels an upload in flight.
  const uploads = useRef<AbortController | null>(null)
  useEffect(() => () => uploads.current?.abort(), [])

  const rows = images.data ?? []
  const max = appearanceLimits.images
  const full = rows.length >= max
  const background = effectiveBackground(spec)
  const shown = background?.kind === 'image' ? background.imageId : null

  const send = async (file: File) => {
    setError(null)
    setStatus(null)
    const refusal = localImageRefusal(file)
    if (refusal) {
      setError(refusal)
      return
    }
    setProgress(0)
    const controller = new AbortController()
    uploads.current = controller
    try {
      const row = await upload(file, { onProgress: setProgress, signal: controller.signal })
      queryClient.setQueryData<AppearanceImageRow[]>(listKey, (old) => [row, ...(old ?? [])])
      void queryClient.invalidateQueries({ queryKey: listKey })
      onChange(withBackgroundImage(latest.current, row.id))
    } catch (failure) {
      if (controller.signal.aborted) return
      setError(failure instanceof ImageUploadFailure ? failure.message : imagesText.failed)
    } finally {
      if (uploads.current === controller) uploads.current = null
      if (!controller.signal.aborted) setProgress(null)
    }
  }

  const confirmRemove = async () => {
    const row = removing
    if (!row) return
    setError(null)
    try {
      await remove.mutateAsync({ id: row.id })
      setRemoving(null)
      queryClient.setQueryData<AppearanceImageRow[]>(listKey, (old) =>
        (old ?? []).filter((one) => one.id !== row.id),
      )
      void queryClient.invalidateQueries({ queryKey: listKey })
      // A saved background on this picture turns solid on the server, a new version of the look.
      void queryClient.invalidateQueries({ queryKey: trpc.appearance.current.queryKey() })
      onChange(withoutImage(latest.current, row.id))
    } catch (failure) {
      setRemoving(null)
      setError(appearanceErrorText(failure, imagesText.removeFailed))
    }
  }

  return (
    <AppearanceSection title={imagesText.title} hint={imagesText.hint}>
      <Box>
        <input
          ref={input}
          type="file"
          accept={UPLOAD_TYPES.join(',')}
          hidden
          data-testid="appearance-image-input"
          onChange={(event: ChangeEvent<HTMLInputElement>) => {
            const file = event.target.files?.[0]
            event.target.value = ''
            if (file) void send(file)
          }}
        />
        <Button
          variant="outlined"
          disabled={full || progress !== null}
          aria-describedby={hintId}
          onClick={() => input.current?.click()}
          sx={{ minHeight: 44 }}
        >
          {imagesText.upload}
        </Button>
        <Typography id={hintId} variant="body2" color="text.secondary" sx={{ mt: 1 }}>
          {full ? imagesText.limit(max) : imagesText.formats}{' '}
          {images.isSuccess ? imagesText.count(rows.length, max) : null}
        </Typography>
        {progress !== null ? (
          <Box role="status" sx={{ mt: 1.5, maxWidth: 400 }}>
            <Typography variant="body2">{imagesText.uploading}</Typography>
            <LinearProgress
              variant="determinate"
              value={Math.round(progress * 100)}
              aria-label={imagesText.uploading}
              sx={{ mt: 1 }}
            />
          </Box>
        ) : null}
        {error ? (
          <Alert severity="error" sx={{ mt: 1.5 }}>
            {error}
          </Alert>
        ) : null}
        <Box role="status" aria-live="polite">
          {status ? (
            <Typography variant="body2" sx={{ mt: 1.5 }}>
              {status}
            </Typography>
          ) : null}
        </Box>
      </Box>

      {images.isSuccess && rows.length === 0 ? (
        <Typography variant="body2" color="text.secondary">
          {imagesText.empty}
        </Typography>
      ) : null}

      {rows.length > 0 ? (
        <Box
          component="ul"
          sx={{
            m: 0,
            p: 0,
            listStyle: 'none',
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 1fr))',
            gap: { xs: 1.5, sm: 2 },
          }}
        >
          {rows.map((row, index) => {
            const name = imagesText.picture(index + 1)
            const current = shown === row.id
            return (
              <Box
                component="li"
                key={row.id}
                aria-label={name}
                sx={{
                  minWidth: 0,
                  overflow: 'hidden',
                  border: '2px solid',
                  borderColor: current ? 'primary.main' : 'divider',
                  borderRadius: radius(12),
                }}
              >
                <Box
                  // A colour from a row reaches CSS only as a checked hex (И1).
                  sx={{
                    height: 96,
                    bgcolor: HEX_PATTERN.test(row.average) ? row.average : 'action.hover',
                  }}
                >
                  {IMAGE_SRC_PATTERN.test(row.url) ? (
                    <Box
                      component="img"
                      src={row.url}
                      alt=""
                      loading="lazy"
                      sx={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
                    />
                  ) : null}
                </Box>
                <Stack spacing={0.5} sx={{ p: 1 }}>
                  <Button
                    variant={current ? 'contained' : 'outlined'}
                    size="small"
                    aria-pressed={current}
                    aria-label={`${current ? imagesText.chosen : imagesText.choose}: ${name}`}
                    onClick={() => {
                      if (!current) onChange(withBackgroundImage(spec, row.id))
                    }}
                    sx={{ minHeight: 44 }}
                  >
                    {current ? imagesText.chosen : imagesText.choose}
                  </Button>
                  {swatchesGiveColours(row.swatches) ? (
                    <Button
                      variant="text"
                      size="small"
                      aria-label={`${imagesText.colours}: ${name}`}
                      onClick={() => {
                        onChange(withColoursFromSwatches(spec, row.swatches))
                        setStatus(imagesText.coloursDone)
                      }}
                      sx={{ minHeight: 44 }}
                    >
                      {imagesText.colours}
                    </Button>
                  ) : null}
                  <Button
                    variant="text"
                    size="small"
                    color="error"
                    aria-label={`${imagesText.remove}: ${name}`}
                    onClick={() => setRemoving(row)}
                    sx={{ minHeight: 44 }}
                  >
                    {imagesText.remove}
                  </Button>
                </Stack>
              </Box>
            )
          })}
        </Box>
      ) : null}

      <Dialog open={removing !== null} onClose={() => setRemoving(null)}>
        <DialogTitle>{imagesText.removeTitle}</DialogTitle>
        <DialogContent>
          <Typography>{imagesText.removeBody}</Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setRemoving(null)} sx={{ minHeight: 44 }}>
            {imagesText.cancel}
          </Button>
          <Button
            color="error"
            loading={remove.isPending}
            onClick={() => void confirmRemove()}
            sx={{ minHeight: 44 }}
          >
            {appearanceText.remove}
          </Button>
        </DialogActions>
      </Dialog>
    </AppearanceSection>
  )
}
