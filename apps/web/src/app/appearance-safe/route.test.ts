import { describe, expect, it, vi } from 'vitest'

vi.mock('@/env', () => ({ env: { web: () => ({ appUrl: 'https://raditi.ru' }) } }))
vi.mock('@/lib/pages-origin', () => ({
  onPagesHost: (headers: Headers) => headers.get('host') === 'x.pages.raditi.ru',
  pagesNotFound: () => new Response(null, { status: 404 }),
}))

const { GET } = await import('./route')

describe('/appearance-safe (docs/plan/109, §E.5)', () => {
  it('sets a session cookie that only switches the look off and leads to the section', async () => {
    const response = await GET(new Request('https://raditi.ru/appearance-safe'))
    expect(response.status).toBe(303)
    expect(response.headers.get('location')).toBe('/settings/appearance')
    const cookie = response.headers.get('set-cookie') ?? ''
    expect(cookie).toBe('raditi-appearance-safe=1; Path=/; HttpOnly; SameSite=Lax; Secure')
    // A session cookie: no expiry.
    expect(cookie).not.toMatch(/Max-Age|Expires/i)
  })

  it('clears the cookie with ?off', async () => {
    const response = await GET(new Request('https://raditi.ru/appearance-safe?off'))
    expect(response.headers.get('set-cookie')).toMatch(/^raditi-appearance-safe=; Max-Age=0;/)
  })

  it('answers 404 on the host of pages', async () => {
    const response = await GET(
      new Request('https://x.pages.raditi.ru/appearance-safe', {
        headers: { host: 'x.pages.raditi.ru' },
      }),
    )
    expect(response.status).toBe(404)
    expect(response.headers.get('set-cookie')).toBeNull()
  })
})
