'use client'

import Alert from '@mui/material/Alert'
import Box from '@mui/material/Box'
import FormControlLabel from '@mui/material/FormControlLabel'
import Switch from '@mui/material/Switch'
import Typography from '@mui/material/Typography'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useId } from 'react'

import { useTRPC } from '@/trpc/client'

import type { AppearanceCurrent } from './appearance-account'
import { appearanceText } from './appearance-texts'

/**
 * «Агент может менять оформление» (docs/plan/109-appearance.md, Оф24): on by default; saved at
 * once, apart from the draft — it is a permission, not part of the look.
 */
export function AgentSection({ allowed }: { allowed: boolean }) {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const hintId = useId()
  const set = useMutation(
    trpc.appearance.setAgentAccess.mutationOptions({
      onSuccess: (result) => {
        queryClient.setQueryData(
          trpc.appearance.current.queryKey(),
          (previous: AppearanceCurrent | undefined) =>
            previous
              ? { ...previous, agentMayChange: result.allowed, version: result.version }
              : previous,
        )
      },
    }),
  )
  const checked = set.isPending ? set.variables.allowed : allowed

  return (
    <Box sx={{ p: { xs: 2.5, sm: 4 } }}>
      <FormControlLabel
        control={
          <Switch
            checked={checked}
            disabled={set.isPending}
            onChange={(_event, next) => set.mutate({ allowed: next })}
            slotProps={{ input: { 'aria-describedby': hintId } }}
          />
        }
        label={
          <Typography component="span" sx={{ fontWeight: 600, fontSize: '1.0625rem' }}>
            {appearanceText.agent}
          </Typography>
        }
        sx={{ minHeight: 44, ml: 0, gap: 1 }}
      />
      <Typography id={hintId} variant="body2" color="text.secondary">
        {appearanceText.agentHint}
      </Typography>
      {set.isError ? (
        <Alert severity="error" sx={{ mt: 2 }}>
          {appearanceText.saveFailed}
        </Alert>
      ) : null}
    </Box>
  )
}
