'use client'

import {
  feedMailLeftText,
  feedMailSentTitle,
  type MailLeftReason,
} from '@repo/domain/tasks/client-feed-labels'
import Box from '@mui/material/Box'
import Typography from '@mui/material/Typography'

import { AppIcon } from '@/components/application/app-icon'
import { radius } from '@/lib/look'
import { nbsp } from '@/lib/nbsp'

// The rows of the built-in MCP «Почта» in the chat (docs/plan/107-agent-mail.md, Пч5): an email
// the agent sent to the client's own verified address, or why one was not sent. The address is
// never shown: the letter always goes to the author of the chat, and nowhere else.

export function FeedMailSent({ row }: { row: { subject: string; preview: string } }) {
  return (
    <Box
      data-feed-mail="sent"
      sx={{
        display: 'flex',
        gap: 1.5,
        alignItems: 'flex-start',
        border: 1,
        borderColor: 'divider',
        borderRadius: radius(12),
        p: 1.5,
      }}
    >
      <Box sx={{ display: 'flex', color: 'text.secondary', pt: 0.25 }} aria-hidden>
        <AppIcon name="mail" size={18} />
      </Box>
      <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.5, minWidth: 0 }}>
        <Typography variant="body2" sx={{ fontWeight: 600 }}>
          {feedMailSentTitle}
        </Typography>
        <Typography variant="body2" sx={{ overflowWrap: 'anywhere' }}>
          {nbsp(`«${row.subject}»`)}
        </Typography>
        <Typography variant="body2" color="text.secondary" sx={{ overflowWrap: 'anywhere' }}>
          {row.preview}
        </Typography>
      </Box>
    </Box>
  )
}

export function FeedMailLeft({ row }: { row: { reason: MailLeftReason } }) {
  return (
    <Box
      data-feed-mail="left"
      sx={{ display: 'flex', alignItems: 'center', gap: 1.5, color: 'text.secondary' }}
    >
      <Box sx={{ display: 'flex' }} aria-hidden>
        <AppIcon name="mail" size={16} />
      </Box>
      <Typography variant="body2" sx={{ overflowWrap: 'anywhere' }}>
        {nbsp(feedMailLeftText(row))}
      </Typography>
    </Box>
  )
}
