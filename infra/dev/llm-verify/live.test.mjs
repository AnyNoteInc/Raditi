import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import { test } from 'node:test'
import { inspect } from 'node:util'

import * as liveModule from './live.mjs'
import { liveStartRefusal, takePlanKey } from './live.mjs'

// Invented for these tests: shaped like a key so that the search has something real to find.
const SYNTHETIC_KEY = 'zai-live-test-0123456789abcdef.SYNTHETICsecret' // gitleaks:allow

test('the live mode refuses to start in CI and with any address override or CA switch', () => {
  assert.equal(liveStartRefusal({ PATH: '/usr/bin', HOME: '/h', ZAI_API_KEY: SYNTHETIC_KEY }), null)
  assert.equal(liveStartRefusal({ CI: '', LLM_UPSTREAM_CA_FILE: ' ' }), null)
  for (const [name, value] of [
    ['CI', 'true'],
    ['CI', '1'],
    ['LLM_BACKEND_URL_ZAI_CODING', 'https://localhost:1'],
    ['LLM_BACKEND_URL_ANYTHING_LATER', 'https://localhost:1'],
    ['LLM_EGRESS_PROXY_URL', 'https://localhost:1'],
    ['LLM_EGRESS_CA_FILE', '/x'],
    ['LLM_UPSTREAM_CA_FILE', '/x'],
    ['NODE_TLS_REJECT_UNAUTHORIZED', '0'],
    ['NODE_USE_SYSTEM_CA', '1'],
    ['NODE_EXTRA_CA_CERTS', '/x'],
    ['NODE_USE_ENV_PROXY', '1'],
    ['SSL_CERT_FILE', '/x'],
    ['SSL_CERT_DIR', '/x'],
    ['NODE_OPTIONS', '--use-system-ca'],
    ['NODE_OPTIONS', '--max-old-space-size=64 --use-openssl-ca'],
    ['NODE_OPTIONS', '--use-bundled-ca'],
  ]) {
    const refusal = liveStartRefusal({ PATH: '/usr/bin', [name]: value })
    assert.ok(refusal?.includes(name), `${name} did not refuse the start`)
    if (!['1', 'true', '0'].includes(value)) assert.equal(refusal.includes(value), false)
  }
  assert.equal(liveStartRefusal({ NODE_OPTIONS: '--max-old-space-size=64' }), null)
})

test('the plan key is read once, leaves the environment and cannot be printed', () => {
  const env = { PATH: '/usr/bin', ZAI_API_KEY: SYNTHETIC_KEY }
  const key = takePlanKey(env)
  assert.equal(Object.hasOwn(env, 'ZAI_API_KEY'), false)
  assert.equal(key.input(), `${SYNTHETIC_KEY}\n`)
  for (const text of [
    String(key),
    `${key}`,
    JSON.stringify(key),
    JSON.stringify({ key }),
    inspect(key),
  ])
    assert.equal(text.includes(SYNTHETIC_KEY), false, text)
  assert.deepEqual(Object.keys(key), [])
  assert.equal(key.foundIn(`a ${SYNTHETIC_KEY} b`), true)
  assert.equal(key.foundIn(Buffer.from(`\0\xff${SYNTHETIC_KEY}\0`, 'latin1')), true)
  assert.equal(key.foundIn(Buffer.from(SYNTHETIC_KEY).toString('base64')), true)
  assert.equal(key.foundIn(Buffer.from(SYNTHETIC_KEY).toString('hex')), true)
  assert.equal(key.foundIn(encodeURIComponent(`Bearer ${SYNTHETIC_KEY}`)), true)
  assert.equal(key.foundIn('nothing here'), false)
  assert.throws(() => takePlanKey(env), /ZAI_API_KEY is not set/)
})

test('the API run takes the same variable, held the same way under its own word', () => {
  assert.equal(liveModule.LIVE_KEY_NAME, 'ZAI_API_KEY')
  const env = { ZAI_API_KEY: SYNTHETIC_KEY }
  const key = liveModule.takeProviderKey(env, { word: 'API key' })
  assert.equal(Object.hasOwn(env, 'ZAI_API_KEY'), false)
  assert.equal(key.input(), `${SYNTHETIC_KEY}\n`)
  for (const text of [String(key), JSON.stringify({ key }), inspect(key)])
    assert.equal(text.includes(SYNTHETIC_KEY), false, text)
  assert.equal(String(key), '[API key]')
  assert.throws(
    () => liveModule.takeProviderKey(env, { word: 'API key' }),
    /ZAI_API_KEY is not set/,
  )
})

test('without a usable key in the environment the live mode refuses to start', () => {
  for (const env of [
    {},
    { ZAI_API_KEY: '' },
    { ZAI_API_KEY: '   ' },
    { ZAI_API_KEY: 'short' },
    { ZAI_API_KEY: `two\nlines-0123456789abcdef` },
    { ZAI_API_KEY: `with space 0123456789abcdef` },
  ]) {
    assert.throws(
      () => takePlanKey(env),
      (error) => {
        assert.match(error.message, /ZAI_API_KEY/)
        if (env.ZAI_API_KEY?.trim()) assert.equal(error.message.includes(env.ZAI_API_KEY), false)
        return error.refusal === true
      },
    )
    assert.equal(Object.hasOwn(env, 'ZAI_API_KEY'), false)
  }
})
