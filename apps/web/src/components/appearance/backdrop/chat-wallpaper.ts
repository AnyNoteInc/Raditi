'use client'

import { useOptionalAppearance } from './backdrop-context'

/**
 * The attribute an open chat sets on its own root while «Фон в чате» is on
 * (docs/plan/109-appearance.md, §B.4 item 5). The content card of the shell turns transparent only
 * while it holds an element with it: a chat that is not found, or still loads, keeps its card.
 */
export const CHAT_WALLPAPER_ATTRIBUTE = 'data-chat-wallpaper'

/**
 * «Фон в чате» (`chat.wallpaper`) is on, and the look has a background to show behind the feed: a
 * solid background is the ground of the window mode and has no layer (plan 109, §B.4). False
 * outside UiProvider.
 */
export function useChatWallpaper(): boolean {
  const tokens = useOptionalAppearance()?.tokens
  return tokens !== undefined && tokens.chat.wallpaper && tokens.backdrop.kind !== 'solid'
}
