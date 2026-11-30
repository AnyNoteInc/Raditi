import { agentBodyHtml } from './agent-markdown.ts'
import { button, layout, p, textLayout } from './layout.ts'
import type { MailData, RenderedEmail } from './schemas.ts'

// The letter the agent composed at the client's request in a chat (docs/plan/107-agent-mail.md,
// Пч7): its subject and body are the agent's, rendered safely; below them our note that the
// agent wrote it, the way back to the chat and the way to turn such letters off.

const NOTE = 'Это письмо подготовил агент Радити по вашей просьбе в чате.'
const OPEN = 'Открыть чат'
const OFF = 'Отправку писем агентом можно выключить в разделе «Настройки → Встроенные MCP».'

export function renderAgentLetter(data: MailData['agent-letter']): RenderedEmail {
  const subject = data.subject
  return {
    subject,
    text: textLayout([
      data.body,
      '—',
      NOTE,
      `${OPEN}: ${data.chatUrl}`,
      `${OFF} ${data.settingsUrl}`,
    ]),
    html: layout(
      subject,
      agentBodyHtml(data.body) +
        '<hr style="margin:24px 0;border:0;border-top:1px solid #d0d7de">' +
        p(NOTE) +
        button(OPEN, data.chatUrl) +
        p(OFF) +
        p(data.settingsUrl),
    ),
  }
}
