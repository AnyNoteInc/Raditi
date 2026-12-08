import Box from '@mui/material/Box'
import Typography from '@mui/material/Typography'
import type { Metadata } from 'next'

import { ProfilePanel } from '@/components/account/profile-panel'
import { ServiceUnavailable } from '@/components/layout/service-unavailable'
import { requireSession, UNAVAILABLE } from '@/lib/access'
import { pageHeading } from '@/lib/look'

export const metadata: Metadata = { title: 'Профиль' }

export default async function ProfilePage() {
  const session = await requireSession()
  if (session === UNAVAILABLE) return <ServiceUnavailable />

  return (
    <Box>
      <Typography component="h1" sx={pageHeading}>
        Профиль
      </Typography>
      <Typography color="text.secondary" sx={{ mt: 1 }}>
        Личный профиль
      </Typography>

      <ProfilePanel user={session.user} />
    </Box>
  )
}
