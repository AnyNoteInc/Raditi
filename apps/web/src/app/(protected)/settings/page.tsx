import Box from '@mui/material/Box'
import Typography from '@mui/material/Typography'
import type { Metadata } from 'next'

import { SettingsPanel } from '@/components/account/settings-panel'
import { ServiceUnavailable } from '@/components/layout/service-unavailable'
import { requireSession, UNAVAILABLE } from '@/lib/access'
import { pageHeading } from '@/lib/look'

export const metadata: Metadata = { title: 'Настройки' }

export default async function SettingsPage() {
  const session = await requireSession()
  if (session === UNAVAILABLE) return <ServiceUnavailable />

  return (
    <Box>
      <Typography component="h1" sx={pageHeading}>
        Общее
      </Typography>
      <Typography color="text.secondary" sx={{ mt: 1 }}>
        Внешний вид, уведомления и письма от Радити.
      </Typography>
      <SettingsPanel email={session.user.email} />
    </Box>
  )
}
