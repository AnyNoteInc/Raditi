import { DomainError } from '../errors.ts'

// Refusals of the built-in MCP «Почта» (docs/plan/107-agent-mail.md). English messages go to the
// agent and logs; Russian texts (`agentMailRefusalTexts`) go to the client.

export const agentMailRefusalCodes = [
  'MAIL_NO_RECIPIENT',
  'MAIL_EMAIL_UNVERIFIED',
  'MAIL_TURN_LIMIT',
  'MAIL_DAILY_LIMIT',
  'MAIL_OFF',
] as const
export type AgentMailRefusalCode = (typeof agentMailRefusalCodes)[number]

const refusal = (code: AgentMailRefusalCode, message: string, httpStatus: number): DomainError =>
  new DomainError(code, message, httpStatus)

export const mailNoRecipient = (): DomainError =>
  refusal('MAIL_NO_RECIPIENT', 'This chat has no author to send an email to', 409)

export const mailEmailUnverified = (): DomainError =>
  refusal(
    'MAIL_EMAIL_UNVERIFIED',
    'The client has not confirmed their email address yet: ask them to confirm their email in account settings first',
    409,
  )

export const mailTurnLimit = (): DomainError =>
  refusal('MAIL_TURN_LIMIT', 'This turn has already reserved the maximum number of emails', 409)

export const mailDailyLimit = (): DomainError =>
  refusal('MAIL_DAILY_LIMIT', 'The daily limit of emails from the agent has been reached', 429)

export const mailOff = (): DomainError =>
  refusal('MAIL_OFF', 'Sending emails is turned off in built-in MCP settings', 403)

export const agentMailRefusalTexts: Readonly<Record<AgentMailRefusalCode, string>> = Object.freeze({
  MAIL_NO_RECIPIENT: 'У этого чата нет автора, которому можно отправить письмо',
  MAIL_EMAIL_UNVERIFIED: 'Почта не подтверждена — подтвердите адрес в настройках аккаунта',
  MAIL_TURN_LIMIT: 'За один ответ агент может отправить не больше трёх писем',
  MAIL_DAILY_LIMIT: 'Исчерпан суточный лимит писем от агента — попробуйте позже',
  MAIL_OFF: 'Отправка писем выключена в разделе «Настройки → Встроенные MCP»',
})

export function agentMailRefusalText(code: string): string | null {
  return (agentMailRefusalTexts as Record<string, string>)[code] ?? null
}
