// Verifies the Z.ai subscription rate and plan-rate files (docs/plan/118-zai-subscription-rates.md)
// and that infra/server/model-setup.sh references existing rate files.
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../../', import.meta.url))
const readJson = (path) => JSON.parse(readFileSync(join(root, path), 'utf8'))

test('2026-12-16-zai-coding-subscription.json matches Lite 20 USD + 20% peak math and all profiles', () => {
  const rates = readJson('infra/billing/rates/2026-12-16-zai-coding-subscription.json')
  assert.equal(rates.rubPerCredit, '6.00')
  assert.ok(rates.basis.length > 0 && rates.basis.length <= 1024)
  assert.equal(rates.prices.length, 7)

  const byModel = new Map(rates.prices.map((row) => [`${row.provider}/${row.model}`, row]))
  const expectedGlm54 = {
    inputPer1m: '21.180615',
    cacheReadPer1m: '5.064930',
    cacheWritePer1m: null,
    outputPer1m: '73.671704',
    vatRate: '0.0000',
    sourceUrl: 'https://docs.z.ai/devpack/overview',
  }
  const expectedFlash = {
    inputPer1m: '5.295154',
    cacheReadPer1m: '1.289255',
    cacheWritePer1m: null,
    outputPer1m: '18.417926',
    vatRate: '0.0000',
    sourceUrl: 'https://docs.z.ai/devpack/overview',
  }
  for (const slug of ['glm-5.4-light', 'glm-5.4-standard', 'glm-5.4-heavy']) {
    const row = byModel.get(`zai-coding/${slug}`)
    assert.deepEqual(row, { provider: 'zai-coding', model: slug, ...expectedGlm54 })
  }
  for (const slug of [
    'glm-5.3-flash-light',
    'glm-5.3-flash-standard',
    'glm-5.3-flash-heavy',
    'glm-5.3-flash-low',
  ]) {
    const row = byModel.get(`zai-coding/${slug}`)
    assert.deepEqual(row, { provider: 'zai-coding', model: slug, ...expectedFlash })
  }
})

test('plan-rates/2026-12-16-zai-coding-subscription.json covers both GLM-5.4 and GLM-5.3-Flash', () => {
  const planRates = readJson('infra/billing/plan-rates/2026-12-16-zai-coding-subscription.json')
  const byModel = new Map(planRates.rows.map((row) => [row.model, row]))
  assert.deepEqual([...byModel.keys()].sort(), ['glm-5.3-flash', 'glm-5.4'])
  assert.deepEqual(byModel.get('glm-5.4').rates, {
    inputUncachedPer10k: '4.6',
    cacheReadPer10k: '1.1',
    outputPer10k: '16',
    offPeakShare: '0.5',
    peak: { timeZone: 'Asia/Singapore', days: [1, 2, 3, 4, 5], fromHour: 14, toHour: 18 },
  })
  assert.deepEqual(byModel.get('glm-5.3-flash').rates, {
    inputUncachedPer10k: '1.15',
    cacheReadPer10k: '0.28',
    outputPer10k: '4',
    offPeakShare: '0.5',
    peak: { timeZone: 'Asia/Singapore', days: [1, 2, 3, 4, 5], fromHour: 14, toHour: 18 },
  })
})

test('infra/server/model-setup.sh names existing rate and plan-rate files', () => {
  const script = readFileSync(join(root, 'infra/server/model-setup.sh'), 'utf8')
  for (const [, file] of script.matchAll(/rates=(20\d{2}-\d{2}-\d{2}-[a-z0-9.-]+\.json)/g)) {
    assert.ok(existsSync(join(root, 'infra/billing/rates', file)), `missing rate file ${file}`)
  }
  for (const [, file] of script.matchAll(/plan=(20\d{2}-\d{2}-\d{2}-[a-z0-9.-]+\.json)/g)) {
    assert.ok(
      existsSync(join(root, 'infra/billing/plan-rates', file)),
      `missing plan-rate file ${file}`,
    )
  }
  assert.match(script, /subscription-rates\)/)
  assert.match(script, /--confirm-mixed-models/)
})
