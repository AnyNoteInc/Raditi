'use client'

import Box from '@mui/material/Box'
import Radio from '@mui/material/Radio'
import RadioGroup from '@mui/material/RadioGroup'
import Stack from '@mui/material/Stack'
import Typography from '@mui/material/Typography'
import useMediaQuery from '@mui/material/useMediaQuery'
import {
  appearanceCatalogEntry,
  type AppearanceCatalogEntry,
  type AppearanceSpec,
  type BackgroundKind,
  type ColourValue,
} from '@repo/domain/appearance'
import {
  CabinetBackdropLayer,
  type BackdropSchemeMode,
  type BackdropTokens,
} from '@repo/ui/backdrop'
import { useThemePreference } from '@repo/ui/providers'
import { useQuery } from '@tanstack/react-query'
import { useMemo, useState, type ReactNode } from 'react'

import { focusRing, headingType, radius } from '@/lib/look'
import { useTRPC } from '@/trpc/client'

import { appearanceTokensOf } from './appearance-bridge'
import { AppearanceSection, type SectionProps } from './appearance-section'
import { useDeviceMotion } from './backdrop/backdrop-context'
import { devicePauses, deviceTouchMotion, type DeviceMotion } from './backdrop/device-motion'
import { BackgroundColourField, BackgroundColourList } from './background-colour-field'
import {
  backgroundEntries,
  backgroundFieldValue,
  backgroundKindOf,
  backgroundMoves,
  effectiveBackground,
  backgroundTileOf,
  backgroundTilesOf,
  withBackgroundField,
  withBackgroundTile,
  withBackgroundKind,
} from './background-edit'
import { CatalogField } from './catalog-field'
import { effectiveValue, pinnedScheme } from './spec-edit'

// «Фон» (docs/plan/109-appearance.md, §B.2, §E.7): the kind and every field of it from the domain's
// catalog, the overlays, and «Готовые фоны». Every preview is still — the layer of ui held by the
// viewer's pause — and moves only while it is hovered or focused, never under reduced motion.
// Changes go to the draft like the rest of the page.

export const backgroundText = Object.freeze({
  title: 'Фон',
  hint: 'Что видно в главной карточке кабинета на большом экране. Текст на фоне всегда читается: если нужно, мы его приглушим.',
  gallery: 'Готовые фоны',
  galleryLiving: 'движется',
  preview: 'Как выглядит фон',
  previewHint: 'Наведите указатель на образец или перейдите к нему клавишей Tab, чтобы фон ожил.',
  motionWide:
    'На телефоне виден неподвижный кадр фона. На планшете фон двигается, если вы включили это в разделе «Движение».',
  motionReduced: 'На этом устройстве движение уменьшено, поэтому фон стоит на месте.',
  imageFirst: 'Чтобы поставить свою картинку, загрузите её ниже, в разделе «Картинки для фона».',
  imageChoose: 'Другую картинку для фона выберите ниже, в разделе «Картинки для фона».',
  overlays: 'Поверх фона',
  overlaysHint: 'Приглушите фон или подкрасьте его, чтобы он не отвлекал.',
})

const CARD_MIN_WIDTH = 132
const noImages = new Map<string, { swatches: string[]; average: string }>()

/** A still or a moving sample of a background: ui's own layer, inside a box of its own. */
export function BackdropPreview({
  backdrop,
  scheme,
  live,
  reducedMotion,
  device,
  height = 72,
}: {
  backdrop: BackdropTokens | null
  scheme: BackdropSchemeMode
  /** Hovered or focused: the sample may move. */
  live: boolean
  reducedMotion: boolean
  /** What this device allows (§B.5): `off` or the governor's economy hold a sample too. */
  device?: DeviceMotion
  height?: number | Record<string, number>
}) {
  const devicePaused = device ? devicePauses(device).length > 0 : false
  const moves = live && !reducedMotion && !devicePaused
  return (
    <Box
      aria-hidden="true"
      data-backdrop-preview={moves ? 'live' : 'still'}
      sx={{ position: 'relative', height, overflow: 'hidden', isolation: 'isolate' }}
    >
      {backdrop ? (
        <CabinetBackdropLayer
          backdrop={backdrop}
          scheme={scheme}
          variant="contained"
          // Still unless asked: the viewer's pause holds a living one on its poster, and what this
          // device chose (motion off, the governor's economy) holds it even while hovered.
          pauses={[
            ...(live && !reducedMotion ? [] : (['user'] as const)),
            ...(device ? devicePauses(device) : []),
          ]}
          reducedMotion={reducedMotion}
          // A touch screen the viewer has not allowed keeps a sample still too (Оф12).
          touchMotion={device ? deviceTouchMotion(device) : false}
        />
      ) : null}
    </Box>
  )
}

function useBackdropScheme(spec: AppearanceSpec): BackdropSchemeMode {
  const { preference } = useThemePreference()
  return pinnedScheme(spec) ?? preference
}

/** The look's own or the system's reduced motion: previews stay still (§B.3). */
function useReducedMotion(spec: AppearanceSpec): boolean {
  const system = useMediaQuery('(prefers-reduced-motion: reduce)', { noSsr: true })
  return system || effectiveValue(spec, 'motion.interface') === 'reduced'
}

function BackgroundField({
  entry,
  spec,
  onChange,
  disabled,
}: SectionProps & { entry: AppearanceCatalogEntry; disabled?: boolean }) {
  const value = backgroundFieldValue(spec, entry)
  const set = (next: unknown) => onChange(withBackgroundField(spec, entry, next))
  switch (entry.type) {
    case 'colour-value':
      return (
        <BackgroundColourField
          name={entry.name}
          value={(value ?? null) as ColourValue | null}
          roles={entry.roles}
          optional={entry.default === null}
          onChange={set}
        />
      )
    case 'colour-list':
      return (
        <BackgroundColourList
          name={entry.name}
          value={(Array.isArray(value) ? value : entry.default) as ColourValue[]}
          min={entry.min}
          max={entry.max}
          roles={entry.roles}
          onChange={set}
        />
      )
    case 'image':
      return null
    default:
      return <CatalogField entry={entry} value={value} onChange={set} disabled={disabled} />
  }
}

function Note({ children }: { children: ReactNode }) {
  return (
    <Typography variant="body2" color="text.secondary">
      {children}
    </Typography>
  )
}

export function BackgroundSection({
  spec,
  onChange,
  userId,
}: SectionProps & {
  /** The owner of the pictures: the address of a picture is built from it. */
  userId: string
}) {
  const trpc = useTRPC()
  const images = useQuery(trpc.appearance.images.list.queryOptions())
  const imageMap = useMemo(
    () => (images.data ? new Map(images.data.map((image) => [image.id, image])) : noImages),
    [images.data],
  )
  const hasImages = (images.data?.length ?? 0) > 0
  const scheme = useBackdropScheme(spec)
  const reduced = useReducedMotion(spec)
  const device = useDeviceMotion()
  const [live, setLive] = useState<string | null>(null)

  const kind = backgroundKindOf(spec)
  const background = effectiveBackground(spec)
  const current = useMemo(
    () => appearanceTokensOf(spec, userId, imageMap)?.backdrop ?? null,
    [spec, userId, imageMap],
  )
  const gallery = useMemo(
    () =>
      backgroundTilesOf().map((item) => ({
        ...item,
        backdrop:
          appearanceTokensOf(withBackgroundTile(spec, item), userId, imageMap)?.backdrop ?? null,
      })),
    [spec, userId, imageMap],
  )
  const chosen = backgroundTileOf(spec)

  const kindEntry = appearanceCatalogEntry('background.kind')
  // «Следовать за указателем» is the aurora's only.
  const aurora = background?.kind === 'motion' && background.preset === 'aurora'
  // A field that changes nothing for the variant on screen is hidden: the angle of a radial
  // gradient, the slant of dots (plan 109, §K).
  const variant =
    background?.kind === 'gradient'
      ? background.type
      : background?.kind === 'pattern'
        ? background.pattern
        : null
  const fields = backgroundEntries(kind, 'background').filter(
    (entry) =>
      (entry.path !== 'background.motion.cursor' || aurora) &&
      (entry.appliesTo === undefined || variant === null || entry.appliesTo.includes(variant)),
  )
  const tintEntry = appearanceCatalogEntry(`background.${kind}.overlay.tint`)
  const tinted = tintEntry ? backgroundFieldValue(spec, tintEntry) != null : false
  const overlays = kind === 'solid' ? [] : backgroundEntries(kind, 'overlay')
  const field = { spec, onChange }
  // Live while the pointer or the focus is on it.
  const hover = (id: string) => ({
    onMouseEnter: () => setLive(id),
    onMouseLeave: () => setLive((now) => (now === id ? null : now)),
    onFocus: () => setLive(id),
    onBlur: () => setLive((now) => (now === id ? null : now)),
  })

  return (
    <AppearanceSection title={backgroundText.title} hint={backgroundText.hint}>
      <Box>
        <Typography component="h3" sx={{ ...headingType, fontSize: '1rem' }}>
          {backgroundText.gallery}
        </Typography>
        <RadioGroup
          name="appearance-background"
          aria-label={backgroundText.gallery}
          value={chosen ?? ''}
          onChange={(_event, next) => {
            const item = gallery.find((one) => one.id === next)
            if (item) onChange(withBackgroundTile(spec, item))
          }}
          sx={{
            mt: 1.5,
            display: 'grid',
            gridTemplateColumns: `repeat(auto-fill, minmax(${CARD_MIN_WIDTH}px, 1fr))`,
            gap: { xs: 1, sm: 1.5 },
          }}
        >
          {gallery.map((item) => (
            <Box
              component="label"
              key={item.id}
              {...hover(item.id)}
              sx={{
                minWidth: 0,
                overflow: 'hidden',
                border: '2px solid',
                borderColor: chosen === item.id ? 'primary.main' : 'divider',
                borderRadius: radius(12),
                cursor: 'pointer',
                '&:hover': { borderColor: 'primary.main' },
                '&:has(.Mui-focusVisible)': {
                  ...focusRing,
                  outlineOffset: 3,
                },
              }}
            >
              <BackdropPreview
                backdrop={item.backdrop}
                scheme={scheme}
                live={live === item.id}
                reducedMotion={reduced}
                device={device}
              />
              <Stack direction="row" sx={{ minHeight: 48, pr: 1, alignItems: 'center' }}>
                <Radio value={item.id} size="small" sx={{ p: 0.75 }} />
                <Typography
                  component="span"
                  sx={{
                    fontSize: '0.875rem',
                    fontWeight: 500,
                    minWidth: 0,
                    overflowWrap: 'anywhere',
                  }}
                >
                  {item.name}
                  {item.background.kind === 'motion' ? (
                    <Typography
                      component="span"
                      color="text.secondary"
                      sx={{ fontSize: '0.8125rem' }}
                    >
                      {`, ${backgroundText.galleryLiving}`}
                    </Typography>
                  ) : null}
                </Typography>
              </Stack>
            </Box>
          ))}
        </RadioGroup>
      </Box>

      {kindEntry ? (
        <CatalogField
          entry={kindEntry}
          value={kind}
          hidden={hasImages || kind === 'image' ? [] : ['image']}
          onChange={(next) => {
            const first = images.data?.[0]?.id
            onChange(withBackgroundKind(spec, next as BackgroundKind, first))
          }}
        />
      ) : null}

      <Box>
        <Typography component="h3" sx={{ ...headingType, fontSize: '1rem' }}>
          {backgroundText.preview}
        </Typography>
        <Box
          tabIndex={0}
          role="img"
          aria-label={backgroundText.preview}
          {...hover('current')}
          sx={{
            mt: 1.5,
            maxWidth: 480,
            border: 1,
            borderColor: 'divider',
            borderRadius: radius(12),
            overflow: 'hidden',
            '&:focus-visible': {
              outline: 'var(--look-focus-width, 2px) solid',
              outlineColor: 'var(--mui-palette-brand-focus, currentColor)',
              outlineOffset: 2,
            },
          }}
        >
          <BackdropPreview
            backdrop={current}
            scheme={scheme}
            live={live === 'current'}
            reducedMotion={reduced}
            device={device}
            height={{ xs: 120, sm: 160 }}
          />
        </Box>
        <Stack spacing={0.5} sx={{ mt: 1 }}>
          {backgroundMoves(spec) ? (
            <>
              <Note>{backgroundText.previewHint}</Note>
              <Note>{reduced ? backgroundText.motionReduced : backgroundText.motionWide}</Note>
            </>
          ) : null}
          {kind === 'image' ? <Note>{backgroundText.imageChoose}</Note> : null}
          {images.isSuccess && !hasImages && kind !== 'image' ? (
            <Note>{backgroundText.imageFirst}</Note>
          ) : null}
        </Stack>
      </Box>

      {fields.map((entry) => (
        <BackgroundField key={entry.path} entry={entry} {...field} />
      ))}

      {overlays.length > 0 ? (
        <Box component="section" aria-label={backgroundText.overlays}>
          <Typography component="h3" sx={{ ...headingType, fontSize: '1rem' }}>
            {backgroundText.overlays}
          </Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
            {backgroundText.overlaysHint}
          </Typography>
          <Stack spacing={3} sx={{ mt: 2 }}>
            {overlays.map((entry) => (
              <BackgroundField
                key={entry.path}
                entry={entry}
                {...field}
                disabled={entry.path.endsWith('.tintStrength') && !tinted}
              />
            ))}
          </Stack>
        </Box>
      ) : null}
    </AppearanceSection>
  )
}
