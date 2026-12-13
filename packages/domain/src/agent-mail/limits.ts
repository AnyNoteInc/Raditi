// Limits of the built-in MCP «Почта» (docs/plan/107-agent-mail.md, Пч5).

export const agentMailLimits = Object.freeze({
  /** Maximum length of an email subject (one line, no control characters). */
  subjectChars: 200,
  /** Maximum length of the email body (plain text or simple Markdown). */
  bodyChars: 20_000,
  /** Keep room for base64 and the rendered letter under SendSay's 5 MB message limit. */
  attachmentBytes: 3 * 1024 * 1024,
  attachments: 10,
  /** At most this many emails reserved in one turn. */
  perTurn: 3,
  /** At most this many emails sent to one user in a rolling 24-hour window. */
  perUserDay: 20,
  /** At most this many emails sent across one workspace in a rolling 24-hour window. */
  perWorkspaceDay: 50,
  /** Excerpt stored in `feed.mail_sent` for the chat card. */
  previewChars: 300,
})

export const AGENT_MAIL_WINDOW_MS = 24 * 60 * 60_000
