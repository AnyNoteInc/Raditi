'use client'

import Alert from '@mui/material/Alert'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import Divider from '@mui/material/Divider'
import Skeleton from '@mui/material/Skeleton'
import Snackbar from '@mui/material/Snackbar'
import Stack from '@mui/material/Stack'
import Typography from '@mui/material/Typography'
import { defaultAppThemeTokens } from '@repo/ui/theme'
import { useMemo } from 'react'

import { radius } from '@/lib/look'

import { AgentSection } from './agent-section'
import { appearanceText } from './appearance-texts'
import { appearanceTokensOf } from './appearance-bridge'
import { BackgroundSection } from './background-section'
import { ChatSection } from './chat-section'
import { ColoursSection } from './colours-section'
import { DraftBar } from './draft-bar'
import { ImagesLibrary } from './images-library'
import { LibrarySection } from './library-section'
import { MotionSection } from './motion-section'
import { PresetsGallery } from './presets-gallery'
import { ResetButton } from './reset-button'
import { APPEARANCE_EDITOR_ID, SafeModeBanner } from './safe-mode-banner'
import { SchemeSection } from './scheme-section'
import { ShareCodeSection } from './share-code-dialog'
import { FocusSection, FrameSection, ShapeSection } from './shape-section'
import { sameSpec } from './spec-edit'
import { TextSection } from './text-section'
import { useAppearanceDraft } from './use-appearance-draft'

const noImages = new Map<string, { swatches: string[]; average: string }>()

/**
 * «Настройки → Оформление» (docs/plan/109-appearance.md, §E.7): every section changes one draft,
 * painted at once on the whole cabinet and kept only by «Сохранить» of the locked bar. Leaving the
 * page drops the draft. The agent's permission, «Мои оформления» and the reset act at once.
 */
export function AppearancePage({ userId, safe = false }: { userId: string; safe?: boolean }) {
  const draft = useAppearanceDraft({ userId, savedMessage: appearanceText.saved })
  const spec = draft.spec
  const field = { spec, onChange: draft.change }
  const tokens = useMemo(
    () => appearanceTokensOf(spec, userId, noImages) ?? defaultAppThemeTokens,
    [spec, userId],
  )

  return (
    <Box sx={{ minWidth: 0 }}>
      <Typography
        component="h1"
        sx={{
          fontFamily: 'inherit',
          fontSize: { xs: '1.75rem', md: '2rem' },
          fontWeight: 600,
          lineHeight: 1.2,
          letterSpacing: '-0.025em',
        }}
      >
        {appearanceText.title}
      </Typography>
      <Typography color="text.secondary" sx={{ mt: 1 }}>
        {appearanceText.lead}
      </Typography>

      {safe ? <SafeModeBanner /> : null}

      {draft.status === 'pending' ? (
        <Box role="status" sx={{ mt: 4 }}>
          <Typography variant="body2" color="text.secondary">
            {appearanceText.loading}
          </Typography>
          <Skeleton variant="rounded" height={320} sx={{ mt: 2 }} />
        </Box>
      ) : draft.status === 'error' ? (
        <Alert
          severity="error"
          sx={{ mt: 4 }}
          action={
            <Button color="inherit" onClick={draft.retry} sx={{ minHeight: 44 }}>
              {appearanceText.retry}
            </Button>
          }
        >
          {appearanceText.loadFailed}
        </Alert>
      ) : (
        <>
          <Stack
            id={APPEARANCE_EDITOR_ID}
            divider={<Divider />}
            sx={{
              mt: 4,
              minWidth: 0,
              bgcolor: 'background.paper',
              border: 1,
              borderColor: 'divider',
              borderRadius: radius(14),
              scrollMarginTop: 16,
            }}
          >
            <SchemeSection {...field} tokens={tokens} />
            <PresetsGallery {...field} />
            <ColoursSection {...field} resolved={draft.resolved} />
            <BackgroundSection {...field} userId={userId} />
            <ImagesLibrary {...field} />
            <TextSection {...field} />
            <ShapeSection {...field} />
            <FocusSection {...field} />
            <MotionSection {...field} />
            <ChatSection {...field} />
            <FrameSection {...field} />
            <LibrarySection
              spec={spec}
              version={draft.version}
              themeId={draft.themeId}
              onApplied={(version, theme) =>
                draft.committed(
                  version,
                  theme.spec,
                  appearanceText.appliedLook(theme.name),
                  draft.saved,
                  theme.id,
                )
              }
            />
            <ShareCodeSection spec={spec} dirty={draft.dirty} onImport={draft.change} />
            <AgentSection allowed={draft.agentMayChange} />
            <ResetButton
              version={draft.version}
              isDefault={sameSpec(draft.saved, { v: 1 })}
              onReset={(version) =>
                draft.committed(version, { v: 1 }, appearanceText.resetDone, draft.saved)
              }
            />
          </Stack>

          {draft.dirty ? (
            <DraftBar
              saving={draft.saving}
              error={draft.saveError}
              disabled={draft.invalid}
              onSave={draft.save}
              onDiscard={draft.discard}
              onReload={draft.reload}
            />
          ) : null}
        </>
      )}

      <Snackbar
        open={draft.undo !== null}
        onClose={(_event, reason) => {
          if (reason !== 'clickaway') draft.dismissUndo()
        }}
        autoHideDuration={10_000}
        message={draft.undoError ? appearanceText.undoFailed : draft.undo?.message}
        action={
          <Button
            color="inherit"
            loading={draft.undoing}
            onClick={draft.undoNow}
            sx={{ minHeight: 44 }}
          >
            {appearanceText.undo}
          </Button>
        }
      />
    </Box>
  )
}
