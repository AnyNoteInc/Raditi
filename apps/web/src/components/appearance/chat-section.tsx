'use client'

import { AppearanceSection, SpecField, type SectionProps } from './appearance-section'
import { appearanceText } from './appearance-texts'
import { effectiveValue } from './spec-edit'

/** The words of «Фон в чате» (docs/plan/109-appearance.md, §B.4 item 5). */
export const chatWallpaperText = {
  wallpaperHint:
    'Фон оформления виден за сообщениями открытого чата, и на телефоне тоже. Каждое сообщение лежит на своей карточке. Нужен фон из раздела «Фон»: со сплошным цветом ничего не меняется.',
  agentCardHint: 'Пока включён фон в чате, ответы агента всегда на карточке.',
} as const

/**
 * «Чат» (docs/plan/109-appearance.md, §A.6): how the client's messages and the agent's answers look,
 * how wide the feed is, and «Фон в чате» (stage 109.11) — which puts the agent's answers on cards.
 */
export function ChatSection({ spec, onChange }: SectionProps) {
  const field = { spec, onChange }
  const wallpaper = effectiveValue(spec, 'chat.wallpaper') === true
  return (
    <AppearanceSection title={appearanceText.chat} hint={appearanceText.chatHint}>
      <SpecField path="chat.userBubble" {...field} />
      <SpecField
        path="chat.agentBubble"
        {...field}
        {...(wallpaper ? { disabled: true, hint: chatWallpaperText.agentCardHint } : {})}
      />
      <SpecField path="chat.width" {...field} />
      <SpecField path="chat.wallpaper" hint={chatWallpaperText.wallpaperHint} {...field} />
    </AppearanceSection>
  )
}
