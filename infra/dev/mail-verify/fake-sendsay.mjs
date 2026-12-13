// The fake of api.sendsay.ru for `pnpm verify:mail` (docs/plan/107-agent-mail.md, Пч10): it speaks
// the wire of sendsay-api 2.x — a POST of `apiversion=100&json=1&request=<json>&request.id=…` — and
// records every `issue.send` it accepts. A key other than the stand's is refused as SendSay refuses
// it. Loopback only; nothing leaves the machine.
import { createServer } from 'node:http'

/** What the fake knows: the key it accepts and the letters it took. */
export function fakeSendsayState({ apiKey }) {
  return { apiKey, letters: [], requests: 0, refuseNext: 0 }
}

// Allow for base64 and form escaping of a full 3 MiB of attachments.
const MAX_BODY = 16 * 1024 * 1024

function readBody(request) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    request.on('data', (chunk) => {
      size += chunk.length
      if (size > MAX_BODY) {
        reject(new Error('body too large'))
        request.destroy()
        return
      }
      chunks.push(chunk)
    })
    request.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    request.on('error', reject)
  })
}

/** One request of sendsay-api, or null for anything else. */
export function parseSendsayRequest(body) {
  const form = new URLSearchParams(body)
  if (form.get('apiversion') !== '100' || form.get('json') !== '1') return null
  const raw = form.get('request')
  if (raw === null) return null
  try {
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null
  } catch {
    return null
  }
}

/** The answer of the fake to one parsed request. */
export function answerSendsay(state, request) {
  state.requests += 1
  if (request === null) return { status: 400, body: { errors: [{ id: 'error/request' }] } }
  if (request.apikey !== state.apiKey)
    return { status: 200, body: { errors: [{ id: 'error/auth/failed', explain: 'apikey' }] } }
  if (request.action !== 'issue.send')
    return { status: 200, body: { errors: [{ id: 'error/action/unknown' }] } }
  if (state.refuseNext > 0) {
    state.refuseNext -= 1
    return { status: 200, body: { errors: [{ id: 'error/temporary', explain: 'try later' }] } }
  }
  const letter = request.letter ?? {}
  state.letters.push({
    to: request['users.list'],
    group: request.group,
    subject: letter.subject,
    fromEmail: letter['from.email'],
    fromName: letter['from.name'],
    html: letter.message?.html,
    text: letter.message?.text,
    attaches: letter.attaches,
  })
  return { status: 200, body: { 'track.id': String(state.letters.length) } }
}

/** Starts the fake on a free loopback port. */
export async function startFakeSendsay(state) {
  const server = createServer(async (request, response) => {
    let answer
    try {
      answer =
        request.method === 'POST'
          ? answerSendsay(state, parseSendsayRequest(await readBody(request)))
          : { status: 405, body: { errors: [{ id: 'error/method' }] } }
    } catch {
      answer = { status: 400, body: { errors: [{ id: 'error/request' }] } }
    }
    response.writeHead(answer.status, { 'content-type': 'application/json' })
    response.end(JSON.stringify(answer.body))
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address()
  return {
    baseUrl: `http://127.0.0.1:${port}/`,
    close: () => new Promise((resolve) => server.close(() => resolve())),
  }
}
