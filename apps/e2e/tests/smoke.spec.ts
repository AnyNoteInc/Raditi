import { expect, test } from '@playwright/test'

// METRICS_TOKEN of the server under test; the fallback is the one in .env.example.
const METRICS_TOKEN = process.env.METRICS_TOKEN ?? 'raditi-dev-metrics'

test('home page renders the landing with the plans of the database', async ({ request }) => {
  const res = await request.get('/')
  expect(res.status()).toBe(200)
  const html = await res.text()
  expect(html).toContain('Радити')
  // Day in a coffee shop, with the schedule and example available before hydration.
  expect(html).toContain('id="hero-title"')
  expect(html).toContain('на своё дело')
  expect(html).toContain('id="autopilot"')
  expect(html).toContain('id="reactor"')
  // Plans come from the seeds (pnpm db:seed), never from a list kept in the page.
  for (const plan of ['Старт', 'Бизнес', 'Агентство']) expect(html).toContain(`<h3>${plan}</h3>`)
  expect(html).not.toContain('Сейчас не удалось загрузить тарифы.')
})

test('legal documents are published', async ({ request }) => {
  const res = await request.get('/terms/user-agreement')
  expect(res.status()).toBe(200)
  expect(await res.text()).toContain('Пользовательское соглашение')
})

test('health tells anonymous callers the status only', async ({ request }) => {
  const res = await request.get('/api/health')
  expect(await res.json()).toEqual({ status: 'ok' })
  expect(res.status()).toBe(200)
})

test('health sees the database, Redis, S3 and Vault with the metrics token', async ({
  request,
}) => {
  const res = await request.get('/api/health', {
    headers: { authorization: `Bearer ${METRICS_TOKEN}` },
  })
  const body = await res.json()
  expect(body.checks).toEqual({ database: 'ok', redis: 'ok', s3: 'ok', vault: 'ok' })
  expect(body.status).toBe('ok')
  expect(res.status()).toBe(200)
})

test('core starts and sees its dependencies', async ({ request }) => {
  const url = 'http://127.0.0.1:8181/health'
  const publicResponse = await request.get(url)
  expect(publicResponse.status()).toBe(200)
  expect(await publicResponse.json()).toEqual({ status: 'ok' })

  const detailedResponse = await request.get(url, {
    headers: { authorization: `Bearer ${METRICS_TOKEN}` },
  })
  expect(detailedResponse.status()).toBe(200)
  expect(await detailedResponse.json()).toEqual({
    status: 'ok',
    checks: { database: 'ok', redis: 'ok', s3: 'ok', vault: 'ok' },
  })
})

test('mcp starts and reports healthy without exposing details', async ({ request }) => {
  const res = await request.get('http://127.0.0.1:8182/health')
  expect(res.status()).toBe(200)
  expect(await res.json()).toEqual({ status: 'ok' })
})
