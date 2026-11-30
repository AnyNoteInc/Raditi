// node --test infra/dev/mail-verify/fake-sendsay.test.mjs — the fake of SendSay itself.
import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  answerSendsay,
  fakeSendsayState,
  parseSendsayRequest,
  startFakeSendsay,
} from './fake-sendsay.mjs'

const wire = (request) =>
  `apiversion=100&json=1&request=${encodeURIComponent(JSON.stringify(request))}&request.id=x`

test('parses the wire of sendsay-api and nothing else', () => {
  assert.deepEqual(parseSendsayRequest(wire({ action: 'issue.send' })), { action: 'issue.send' })
  assert.equal(parseSendsayRequest('apiversion=99&json=1&request={}'), null)
  assert.equal(parseSendsayRequest('apiversion=100&json=1&request=[1]'), null)
  assert.equal(parseSendsayRequest('apiversion=100&json=1&request=nope'), null)
})

test('takes a letter with the key, refuses without it', () => {
  const state = fakeSendsayState({ apiKey: 'k' })
  const letter = {
    action: 'issue.send',
    apikey: 'k',
    'users.list': 'a@example.ru',
    group: 'personal',
    letter: {
      subject: 'S',
      'from.email': 'f@example.ru',
      message: { html: '<p>h</p>', text: 't' },
    },
  }
  assert.equal(answerSendsay(state, letter).status, 200)
  assert.equal(state.letters[0].to, 'a@example.ru')
  assert.equal(state.letters[0].html, '<p>h</p>')
  assert.ok(answerSendsay(state, { ...letter, apikey: 'other' }).body.errors)
  assert.equal(state.letters.length, 1)
  state.refuseNext = 1
  assert.equal(answerSendsay(state, letter).body.errors[0].id, 'error/temporary')
  assert.equal(state.letters.length, 1)
})

test('serves over loopback HTTP', async () => {
  const state = fakeSendsayState({ apiKey: 'k' })
  const fake = await startFakeSendsay(state)
  try {
    const response = await fetch(fake.baseUrl, {
      method: 'POST',
      body: wire({ action: 'issue.send', apikey: 'k', 'users.list': 'a@example.ru', letter: {} }),
    })
    assert.equal(response.status, 200)
    assert.equal((await response.json())['track.id'], '1')
  } finally {
    await fake.close()
  }
})
