import { env } from '@/env'
import { APPEARANCE_SAFE_COOKIE, APPEARANCE_SETTINGS_PATH } from '@/lib/appearance/safe-mode'
import { cabinetOnly } from '@/server/cabinet-only'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** Whether the cabinet is served over https: the cookie is then Secure. */
function secure(): boolean {
  try {
    return env.web().appUrl.startsWith('https://')
  } catch {
    return true
  }
}

/**
 * The safe mode of the look (docs/plan/109-appearance.md, §E.5, Оф25): a session cookie that only
 * switches the account's look off in this browser, then the section where it can be fixed. A link
 * from anywhere can at most switch the look off; nothing is read or written in the database.
 * `?off` — «Включить» of the banner: the cookie is cleared and the look is back.
 */
export const GET = cabinetOnly((request: Request) => {
  const off = new URL(request.url).searchParams.has('off')
  const cookie = [
    off ? `${APPEARANCE_SAFE_COOKIE}=; Max-Age=0` : `${APPEARANCE_SAFE_COOKIE}=1`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    ...(secure() ? ['Secure'] : []),
  ].join('; ')
  return Promise.resolve(
    new Response(null, {
      status: 303,
      headers: {
        location: APPEARANCE_SETTINGS_PATH,
        'set-cookie': cookie,
        'cache-control': 'no-store',
      },
    }),
  )
})
