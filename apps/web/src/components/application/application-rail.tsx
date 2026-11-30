'use client'

import Box from '@mui/material/Box'
import { MOTION_MIN_WIDTH } from '@repo/ui/backdrop'
import { BrandMark } from '@repo/ui/components'
import Link from 'next/link'
import { usePathname } from 'next/navigation'

import { BackdropPauseButton } from '@/components/appearance/backdrop/backdrop-pause-button'
import { CreditRing } from '@/components/billing/credit-ring'
import { radius } from '@/lib/look'

import { AppIcon, type AppIconName } from './app-icon'
import type { ApplicationUser } from './user-avatar'
import { UserMenu } from './user-menu'

/** A section of the rail: its label under the icon, and the name of its link when it says more. */
interface RailSection {
  href: string
  label: string
  /** The accessible name of the link; absent — its label. */
  name?: string
  icon: AppIconName
}

/** The sections of the cabinet, in the order of the rail (docs/plan/61-chats-first.md, К3). */
const sections: readonly RailSection[] = [
  { href: '/chats', label: 'Чаты', icon: 'chat' },
  // After «Чаты» and before «Страницы» (owner's request of 15.11.2026, docs/plan/82, Зп1). The
  // label is «Задачи»: «Расписание» is 65 px at 11 px of Golos Text, over the 60 px of an item.
  { href: '/scheduled', label: 'Задачи', name: 'Запланированные задачи', icon: 'timer' },
  // Between «Задачи» and «Страницы» (docs/plan/88-artifacts.md, Ар43).
  { href: '/artifacts', label: 'Артефакты', icon: 'artifacts' },
  // After «Чаты» (owner's answer of 13.11.2026, docs/plan/69-pages.md, Ст30), before «Проекты».
  { href: '/pages', label: 'Страницы', icon: 'pages' },
  // The last section (docs/plan/84-projects.md).
  { href: '/projects', label: 'Проекты', icon: 'projects' },
]

/**
 * A window this low — a phone on its side — shows the rail without labels and closer together,
 * and scrolls it if it still does not fit: the account menu at its foot stays in reach (Зп1).
 */
const LOW = '@media (max-height: 480px)'

/** The shell is layered over a background of the look from `md` (plan 109, §B.4). */
const LAYERED = '[data-backdrop="layered"] &'

const within = (pathname: string, href: string) =>
  pathname === href || pathname.startsWith(`${href}/`)

/**
 * The rail of the cabinet: the mark, «Чаты», «Задачи» (the scheduled tasks), «Артефакты», «Страницы» and «Проекты», the
 * credits over the account menu. Its width is `--app-rail-width` of the shell, which
 * stands it in. The current section follows the address.
 */
export function ApplicationRail({
  user,
  hiddenOnPhone = false,
}: {
  user: ApplicationUser
  /** An item that takes the whole phone screen: its way back stands in place of the rail. */
  hiddenOnPhone?: boolean
}) {
  const pathname = usePathname()
  return (
    <Box
      component="aside"
      aria-label="Боковая панель"
      data-application-rail=""
      sx={{
        position: 'fixed',
        inset: '0 auto 0 0',
        width: 'var(--app-rail-width)',
        height: '100dvh',
        display: { xs: hiddenOnPhone ? 'none' : 'flex', sm: 'flex' },
        flexDirection: 'column',
        alignItems: 'center',
        // From `md` the rail lies on the ground of the page, beside the cards (docs/plan/64, Н1).
        bgcolor: { xs: 'background.default', md: 'transparent' },
        // A whole value: a responsive `borderRight: 1` takes the colour of the text, not the rule's.
        borderRight: { xs: '1px solid var(--mui-palette-divider)', md: 'none' },
        // Over a background of the look (plan 109, §B.4, И3) the rail is an opaque plate from `md`
        // with its rule: its labels never lie on the background.
        [LAYERED]: {
          [`@media (min-width: ${MOTION_MIN_WIDTH}px)`]: {
            backgroundColor: 'var(--mui-palette-brand-plate)',
            borderRight: '1px solid var(--mui-palette-divider)',
          },
        },
        zIndex: 1100,
        pt: 1.5,
        pl: 'env(safe-area-inset-left)',
        pb: 'max(12px, env(safe-area-inset-bottom))',
        overflowX: 'hidden',
        overflowY: 'auto',
        overscrollBehavior: 'contain',
        scrollbarWidth: 'none',
        [LOW]: { pt: 1, pb: 'max(8px, env(safe-area-inset-bottom))' },
      }}
    >
      <Box
        component={Link}
        href="/chats"
        aria-label="Радити — главная страница"
        sx={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          flexShrink: 0,
          width: 44,
          height: 44,
          mb: 3,
          borderRadius: 2,
          [LOW]: { mb: 1 },
        }}
      >
        <BrandMark size={30} withWordmark={false} />
      </Box>
      <Box
        component="nav"
        aria-label="Основная навигация"
        sx={{
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: 0.75,
          flexShrink: 0,
          [LOW]: { gap: 0.25 },
        }}
      >
        {sections.map(({ href, label, name, icon }) => {
          const current = within(pathname, href)
          return (
            <Box
              key={href}
              component={Link}
              href={href}
              aria-label={name ?? label}
              aria-current={current ? 'page' : undefined}
              sx={{
                flexShrink: 0,
                width: { xs: 48, sm: 60 },
                minHeight: { xs: 48, sm: 56 },
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 0.5,
                borderRadius: radius(14),
                color: 'text.secondary',
                fontSize: '0.6875rem',
                lineHeight: '14px',
                // «Артефакты» is half a pixel wider than an item: every label is a little tighter (Ар43).
                letterSpacing: '-0.01em',
                fontWeight: 500,
                textDecoration: 'none',
                '&:hover': { bgcolor: 'action.hover', color: 'text.primary' },
                '&[aria-current="page"]': {
                  bgcolor: { xs: 'action.selected', md: 'background.paper' },
                  boxShadow: { md: 'inset 0 0 0 1px var(--mui-palette-divider)' },
                  color: 'text.primary',
                  fontWeight: 600,
                  '& svg': { color: 'primary.main' },
                },
                [LOW]: { minHeight: 44 },
              }}
            >
              <AppIcon name={icon} />
              {/* On the narrow rail of a phone the label is only read: the link is named by it. */}
              <Box
                component="span"
                aria-hidden="true"
                sx={{ display: { xs: 'none', sm: 'block' }, [LOW]: { display: 'none' } }}
              >
                {label}
              </Box>
            </Box>
          )
        })}
      </Box>
      {/* The credits over the account menu, as on the page of a site (29.10.2026). */}
      <Box
        sx={{
          mt: 'auto',
          pt: 2,
          flexShrink: 0,
          [LOW]: { pt: 1 },
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: 0.75,
        }}
      >
        {/* The pause of a moving background, over the credits (plan 109, §B.5). */}
        <BackdropPauseButton />
        <CreditRing placement="sidebar" />
        <UserMenu user={user} placement="sidebar" />
      </Box>
    </Box>
  )
}
