'use client'

import Alert from '@mui/material/Alert'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import Divider from '@mui/material/Divider'
import Link from '@mui/material/Link'
import Skeleton from '@mui/material/Skeleton'
import Stack from '@mui/material/Stack'
import Switch from '@mui/material/Switch'
import Typography from '@mui/material/Typography'
import { LockedSurface } from '@repo/ui/components'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import { AppearanceRow } from '@/components/appearance/appearance-row'
import { useTRPC } from '@/trpc/client'
import { radius } from '@/lib/look'

import { AgentInstructions } from './agent-instructions'
import { AgentMemorySettings } from './agent-memory-settings'
import { NotificationSettings } from './notification-settings'
import { TelegramSettings } from './telegram-settings'

const MARKETING_SLUG = 'marketing-consent'
export function SettingsPanel({ email }: { email: string }) {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const listOptions = trpc.consent.list.queryOptions()
  const consents = useQuery(listOptions)
  const marketing = consents.data?.find((consent) => consent.slug === MARKETING_SLUG)

  const saveMarketing = useMutation(
    trpc.consent.setMarketing.mutationOptions({
      onMutate: async () => {
        await queryClient.cancelQueries({ queryKey: listOptions.queryKey })
      },
      onSuccess: (_result, { granted }) => {
        queryClient.setQueryData(listOptions.queryKey, (previous) =>
          previous?.map((consent) =>
            consent.slug === MARKETING_SLUG
              ? {
                  ...consent,
                  accepted: granted,
                  acceptedVersion: granted ? consent.version : null,
                }
              : consent,
          ),
        )
        void queryClient.invalidateQueries({ queryKey: listOptions.queryKey })
      },
    }),
  )

  return (
    <Stack
      divider={<Divider />}
      sx={{
        mt: 4,
        bgcolor: 'background.paper',
        border: 1,
        borderColor: 'divider',
        borderRadius: radius(14),
      }}
    >
      <AppearanceRow />

      <AgentInstructions />

      <AgentMemorySettings />

      <NotificationSettings />

      <TelegramSettings />

      {/* A consent keeps the platform's look under any appearance (plan 109, §E.4). */}
      <LockedSurface sx={{ p: { xs: 2.5, sm: 4 }, bgcolor: 'background.paper' }}>
        <Stack
          direction="row"
          spacing={2}
          sx={{ alignItems: 'flex-start', justifyContent: 'space-between' }}
        >
          <Box sx={{ maxWidth: 520 }}>
            <Typography
              id="marketing-label"
              component="h2"
              sx={{ fontWeight: 600, fontSize: '1.0625rem' }}
            >
              Новости и предложения
            </Typography>
            <Typography
              id="marketing-description"
              color="text.secondary"
              variant="body2"
              sx={{ mt: 0.5 }}
            >
              Письма о новых возможностях и специальных предложениях Радити. Можно отключить в любой
              момент.
            </Typography>
            <Link
              href="/terms/marketing-consent"
              variant="body2"
              sx={{
                display: 'inline-flex',
                alignItems: 'center',
                minHeight: 44,
                mt: 0.5,
                textUnderlineOffset: '3px',
              }}
            >
              Согласие на рассылку
            </Link>
          </Box>
          {consents.isPending ? (
            <Skeleton variant="rounded" width={42} height={24} sx={{ mt: 1, flexShrink: 0 }} />
          ) : (
            <Switch
              checked={marketing?.accepted ?? false}
              disabled={saveMarketing.isPending || consents.isError || !marketing}
              onChange={(_event, granted) => saveMarketing.mutate({ granted })}
              slotProps={{
                input: {
                  'aria-labelledby': 'marketing-label',
                  'aria-describedby': 'marketing-description',
                },
              }}
              sx={{
                mt: -0.5,
                mr: -1,
                flexShrink: 0,
                height: 44,
                py: '15px',
                '& .MuiSwitch-switchBase': { top: 3 },
              }}
            />
          )}
        </Stack>
        <Box role="status" aria-live="polite">
          {consents.isPending ? (
            <Typography variant="body2" color="text.secondary" sx={{ mt: 1.5 }}>
              Загружаем настройки рассылки…
            </Typography>
          ) : saveMarketing.isPending ? (
            <Typography variant="body2" color="text.secondary" sx={{ mt: 1.5 }}>
              Сохраняем…
            </Typography>
          ) : saveMarketing.isSuccess ? (
            <Typography variant="body2" color="text.secondary" sx={{ mt: 1.5 }}>
              {saveMarketing.variables.granted ? 'Рассылка включена.' : 'Рассылка отключена.'}
            </Typography>
          ) : null}
        </Box>
        {consents.isError || (!consents.isPending && !marketing) ? (
          <Alert
            severity="error"
            sx={{ mt: 2 }}
            action={
              <Button
                color="inherit"
                size="small"
                loading={consents.isFetching}
                onClick={() => void consents.refetch()}
              >
                Повторить
              </Button>
            }
          >
            Не удалось загрузить настройку рассылки.
          </Alert>
        ) : null}
        {saveMarketing.isError ? (
          <Alert severity="error" sx={{ mt: 2 }}>
            Не удалось сохранить настройку. Попробуйте переключить её ещё раз.
          </Alert>
        ) : null}
      </LockedSurface>

      <Stack
        direction={{ xs: 'column', sm: 'row' }}
        spacing={1}
        sx={{
          p: { xs: 2.5, sm: 4 },
          justifyContent: 'space-between',
          alignItems: { sm: 'center' },
        }}
      >
        <Box sx={{ flexShrink: 0 }}>
          <Typography component="h2" sx={{ fontWeight: 600, fontSize: '1.0625rem' }}>
            Электронная почта
          </Typography>
          <Typography color="text.secondary" variant="body2" sx={{ mt: 0.5 }}>
            Адрес для входа в аккаунт.
          </Typography>
        </Box>
        <Typography sx={{ overflowWrap: 'anywhere', textAlign: { sm: 'right' } }}>
          {email}
        </Typography>
      </Stack>
    </Stack>
  )
}
