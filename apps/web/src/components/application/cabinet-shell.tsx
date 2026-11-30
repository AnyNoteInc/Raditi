'use client'

import Box from '@mui/material/Box'
import type { SxProps, Theme } from '@mui/material/styles'
import { useRef, type CSSProperties, type ReactNode } from 'react'

import {
  BackdropMotionProvider,
  useOptionalAppearance,
} from '@/components/appearance/backdrop/backdrop-context'
import { CabinetBackdrop } from '@/components/appearance/backdrop/cabinet-backdrop'
import {
  CHAT_WALLPAPER_ATTRIBUTE,
  useChatWallpaper,
} from '@/components/appearance/backdrop/chat-wallpaper'
import { useResetScroll } from '@/components/appearance/backdrop/use-reset-scroll'
import {
  CABINET_GAP,
  CABINET_GAP_VAR,
  CABINET_PANEL_DEFAULT_WIDTH,
  CABINET_RAIL_WIDTH,
  type CabinetPanelState,
} from '@/lib/cabinet-panel'
import { radius } from '@/lib/look'

import { ApplicationRail } from './application-rail'
import { applicationSurface } from './application-surface'
import { CABINET_PANEL_ID, CabinetPanelProvider, useCabinetPanel } from './cabinet-panel'
import { PANEL_WIDTH_VAR, PanelResizer } from './panel-resizer'
import { SkipLink } from './skip-link'
import type { ApplicationUser } from './user-avatar'

// The frame of every page of the cabinet (docs/plan/64-cabinet-navigation.md, Н1): from `md` the
// rail lies on the ground of the page, and the panel beside it and the content are cards with a
// gap between them. Below `md` there are no cards: the rail, and the content to the edges.

/**
 * The width of the panel beside the rail, from `md`: the variable the shell sets from the viewer's
 * choice — the edge of the panel is dragged —, else the default.
 */
export const CABINET_PANEL_WIDTH = `var(${PANEL_WIDTH_VAR}, ${CABINET_PANEL_DEFAULT_WIDTH}px)`
export { CABINET_GAP, CABINET_GAP_VAR }
/** The corners of the cards of the cabinet: 18 px at the platform's look, scaled by «Скругления». */
export const CABINET_RADIUS = radius(18)

/** The rail with the side of a phone held sideways. */
const railWidth = (width: number) => `calc(${width}px + env(safe-area-inset-left))`

/**
 * The ground of the page under the cards: a shade below the cards in both colour schemes. The
 * theme's `brand.ground` role (plan 109, §B.4): `paper2` and `ink` in the platform's look.
 */
const GROUND = 'var(--mui-palette-brand-ground)'

/** The name of the content card in the layered mode, where it is a region that scrolls itself. */
export const CONTENT_LABEL = 'Содержимое'

export const cabinetGround = () => ({ backgroundColor: GROUND })

/**
 * Where the content starts from the left from `md`: past the rail, and past the panel while it
 * is shown. The shell sets the variables; the parts that stand fixed beside it read them.
 */
export const CONTENT_LEFT = 'calc(var(--app-rail-width) + var(--cabinet-panel-space))'

/** The rim and the shadow of the shell's cards, from the appearance (plan 109, §A.6). */
const CARD_BORDER = 'var(--look-card-border, var(--mui-palette-divider))'
const CARD_SHADOW = 'var(--look-card-shadow, 0 0 0 0 transparent)'

/**
 * A card fixed beside the rail from `md`: the panel of a page. Hidden below `md` and while the
 * viewer has hidden it. The list of chats draws itself with these styles in the flow of the page
 * below `md`, so it does not take this component.
 */
export const cabinetPanelSx = (open: boolean) =>
  ({
    position: 'fixed',
    top: CABINET_GAP_VAR,
    bottom: CABINET_GAP_VAR,
    left: 'var(--app-rail-width)',
    width: CABINET_PANEL_WIDTH,
    display: open ? 'flex' : 'none',
    flexDirection: 'column',
    overflowY: 'auto',
    bgcolor: 'background.paper',
    border: 1,
    borderColor: CARD_BORDER,
    borderRadius: CABINET_RADIUS,
    boxShadow: CARD_SHADOW,
    zIndex: 1100,
  }) as const

/** The panel of a page from `md` (Н2): a labelled card with the id the toggles name. */
export function CabinetPanel({ label, children }: { label: string; children: ReactNode }) {
  const { open } = useCabinetPanel()
  return (
    <Box
      component="aside"
      id={CABINET_PANEL_ID}
      aria-label={label}
      sx={{ ...cabinetPanelSx(open), display: { xs: 'none', md: open ? 'flex' : 'none' } }}
    >
      {children}
      <PanelResizer />
    </Box>
  )
}

/** Marks of the outermost box that the parts of a page find it by. */
type RootMarks = Readonly<Record<`data-${string}`, string>>

function Frame({
  children,
  style,
  marks,
  layered,
  wallpaper,
  sx,
}: {
  children: ReactNode
  style?: CSSProperties
  marks?: RootMarks
  /** A background of the look lies under the cards from `md` (plan 109, §B.4). */
  layered: boolean
  /** «Фон в чате»: the background is drawn at every width, behind the chat (§B.4 item 5). */
  wallpaper: boolean
  sx?: SxProps<Theme>
}) {
  const { open, present } = useCabinetPanel()
  const space = present && open ? `calc(${CABINET_PANEL_WIDTH} + ${CABINET_GAP_VAR})` : '0px'
  return (
    <Box
      data-cabinet-shell=""
      data-backdrop={layered ? 'layered' : undefined}
      data-wallpaper={wallpaper ? '' : undefined}
      {...marks}
      style={style}
      sx={[
        // One block for `md`: a responsive value and a key of the same media query would be two
        // rules of one name, and the second would drop the first.
        (theme) => ({
          '--cabinet-panel-space': '0px',
          '--cabinet-gap': '0px',
          // The margins of the content card stay inside: they would collapse through this box.
          display: 'flow-root',
          // Below `md` the page is the content itself; from `md` the ground under the cards.
          backgroundColor: theme.vars?.palette.background.paper,
          // «Фон в чате» draws the backdrop below `md` too: it paints over this box from there.
          ...(wallpaper && { isolation: 'isolate' }),
          [theme.breakpoints.up('md')]: {
            '--cabinet-panel-space': space,
            // «Поля вокруг карточек» of an appearance (plan 109, §A.4); 10 px at the platform's look.
            '--cabinet-gap': `var(--look-gap, ${CABINET_GAP}px)`,
            ...cabinetGround(),
            // The backdrop's negative z-index paints over this ground and under the cards.
            ...(layered && { isolation: 'isolate' }),
          },
        }),
        ...(Array.isArray(sx) ? sx : [sx]),
      ]}
    >
      {children}
    </Box>
  )
}

/**
 * A page of the cabinet: the rail, the panel when the page has one, and the content as a card.
 * The content scrolls with the window; a frame fixed over its edges from `md` keeps the rounded
 * corners and the gap around it while it scrolls, and lets every click through.
 */
export function CabinetShell({
  user,
  panel,
  panelState = 'open',
  panelWidth = null,
  skipTarget,
  railHiddenOnPhone = false,
  wallpaper = false,
  style,
  marks,
  sx,
  contentSx,
  frameSx,
  children,
}: {
  user: ApplicationUser
  /** The panel of the page (`CabinetPanel`), or `true` when the page draws it itself. */
  panel?: ReactNode
  /** What the server read from the cookie of the panel. */
  panelState?: CabinetPanelState
  /** The width the viewer dragged the panel to, from its cookie; null — the default. */
  panelWidth?: number | null
  /** The id of the element that holds the page's content. */
  skipTarget: string
  /** An item that takes the whole phone screen: its way back stands in place of the rail. */
  railHiddenOnPhone?: boolean
  /**
   * The page may show «Фон в чате» (`chat.wallpaper`, plan 109, §B.4 item 5): an open chat. The
   * card turns transparent at every width while it holds the chat's marked root.
   */
  wallpaper?: boolean
  /** CSS variables of the page, set on the outermost box. */
  style?: CSSProperties
  /** Marks of the outermost box: the chats find their shell by one. */
  marks?: RootMarks
  sx?: SxProps<Theme>
  /** The card of the content: a page that stands at the height of the window says so here. */
  contentSx?: SxProps<Theme>
  /** The frame over the edges of the content: a page with a card on the right moves its edge. */
  frameSx?: SxProps<Theme>
  children: ReactNode
}) {
  const present = panel !== undefined && panel !== false && panel !== null
  const backdrop = useOptionalAppearance()?.tokens.backdrop
  const layered = backdrop !== undefined && backdrop.kind !== 'solid'
  // The look asks for the background behind the chat, and this page is an open chat.
  const chatWallpaper = useChatWallpaper()
  const behindChat = wallpaper && layered && chatWallpaper
  const card = useRef<HTMLDivElement>(null)
  useResetScroll(card, layered)
  return (
    <CabinetPanelProvider present={present} initial={panelState}>
      <BackdropMotionProvider>
        <Frame
          layered={layered}
          wallpaper={behindChat}
          style={
            panelWidth === null
              ? style
              : ({ ...style, [PANEL_WIDTH_VAR]: `${panelWidth}px` } as CSSProperties)
          }
          marks={marks}
          sx={[
            {
              ...applicationSurface,
              '--app-rail-width': {
                xs: railHiddenOnPhone ? '0px' : railWidth(56),
                sm: railWidth(CABINET_RAIL_WIDTH),
              },
            },
            ...(Array.isArray(sx) ? sx : [sx]),
          ]}
        >
          {/* First: fixed under everything else of the isolated frame (plan 109, §B.4). */}
          {layered ? <CabinetBackdrop phone={behindChat} /> : null}
          <SkipLink target={skipTarget} left={{ xs: 8, sm: 84 }} />
          <ApplicationRail user={user} hiddenOnPhone={railHiddenOnPhone} />
          {panel === true ? null : panel}
          <Box
            ref={card}
            data-cabinet-content=""
            // The card scrolls itself over a background: it is a stop of Tab and a named region, so
            // PageDown, Space and the arrows reach it (useResetScroll also hands it the focus).
            tabIndex={layered ? 0 : undefined}
            role={layered ? 'region' : undefined}
            aria-label={layered ? CONTENT_LABEL : undefined}
            sx={[
              (theme) => ({
                ml: CONTENT_LEFT,
                mr: 'calc(var(--cabinet-gap) + env(safe-area-inset-right))',
                my: 'var(--cabinet-gap)',
                minWidth: 0,
                minHeight: 'calc(100dvh - 2 * var(--cabinet-gap))',
                display: 'flex',
                flexDirection: 'column',
                bgcolor: 'background.paper',
                borderRadius: { md: CABINET_RADIUS },
                // The layered mode (plan 109, §B.4): from `md` the card stands at the height of the
                // window and scrolls inside itself, so nothing scrolls past its edges over the
                // background, and the frame over it needs no ring of the ground.
                ...(layered && {
                  [theme.breakpoints.up('md')]: {
                    height: 'calc(100dvh - 2 * var(--cabinet-gap))',
                    overflowY: 'auto',
                    overscrollBehavior: 'contain',
                    scrollbarGutter: 'stable',
                    // The ring of the focus is drawn inside: the frame covers the edge of the card.
                    '&:focus-visible': { outlineOffset: '-3px' },
                  },
                  // Print hides the backdrop and goes back to the window mode (plan 109, §B.3):
                  // a card cut at the height of the window would print one screen only.
                  '@media print': { height: 'auto', overflowY: 'visible' },
                }),
                // «Фон в чате» (§B.4 item 5): the same layer shows through the card at every width,
                // while the chat itself stands in it — its rows, head and field are on surfaces of
                // their own (И3). A chat that is not found or still loads keeps the card.
                ...(behindChat && {
                  [`&:has([${CHAT_WALLPAPER_ATTRIBUTE}])`]: { bgcolor: 'transparent' },
                  // Print hides the backdrop: the card prints on paper (one rule of this name).
                  '@media print': {
                    height: 'auto',
                    overflowY: 'visible',
                    [`&:has([${CHAT_WALLPAPER_ATTRIBUTE}])`]: { bgcolor: 'background.paper' },
                  },
                }),
              }),
              ...(Array.isArray(contentSx) ? contentSx : [contentSx]),
            ]}
          >
            {children}
          </Box>
          <Box
            aria-hidden="true"
            sx={[
              {
                display: { xs: 'none', md: 'block' },
                position: 'fixed',
                top: CABINET_GAP_VAR,
                bottom: CABINET_GAP_VAR,
                left: CONTENT_LEFT,
                right: `calc(${CABINET_GAP_VAR} + env(safe-area-inset-right))`,
                border: 1,
                borderColor: CARD_BORDER,
                borderRadius: CABINET_RADIUS,
                pointerEvents: 'none',
                zIndex: 1080,
                // The ground is painted around the card: what scrolls past its edges hides under it.
                // Over a background the card scrolls itself: the frame draws its border only.
                // The card's own shadow comes first, so it lies over that ground.
                boxShadow: layered
                  ? CARD_SHADOW
                  : `${CARD_SHADOW}, 0 0 0 calc(${CABINET_GAP_VAR} + 4px) ${GROUND}`,
              },
              ...(Array.isArray(frameSx) ? frameSx : [frameSx]),
            ]}
          />
        </Frame>
      </BackdropMotionProvider>
    </CabinetPanelProvider>
  )
}
