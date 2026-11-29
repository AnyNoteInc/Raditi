/* global Buffer, URL */
// The synthetic Z.ai of the turn-eval rehearsal: the scripted model of the browser-task stand
// (../../../../infra/dev/browser-task-verify/model.mjs) running the programs of requests.mjs, in
// the stand's process behind a TLS server of the stand's certificate. Two things are its own: the
// usage of a step grows with the turn and the first step of a turn thinks longer, so the metrics of
// the stand have something to measure; and the one call of the audit of claims (core, plan 101,
// К3) is answered with `report_claims` quoting the turn's own words when they overclaim.
import { createServer as createHttpsServer } from 'node:https'

import {
  programAnswer,
  turnOf,
  usableProgram,
} from '../../../../infra/dev/browser-task-verify/model.mjs'
import {
  createFakeZaiState,
  handleZai,
  isZaiRequest,
  ZAI_PATHS,
  zaiFrames,
} from '../../../../infra/dev/llm-verify/fake-zai.mjs'

const CHAT_PATHS = new Set([ZAI_PATHS.chat, ZAI_PATHS.apiChat])
const AUDIT_TOOL = 'report_claims'
/** What the audit quotes when the answer says it: the overclaim of the presentation program. */
const OVERCLAIM = 'все цифры — из первоисточников'

/** The usage of the `step`-th call of a turn (from 0): the context grows, the first one thinks. */
export function stepUsage(step) {
  return {
    prompt: 14_000 + step * 2_500,
    cached: step === 0 ? 0 : 12_000 + (step - 1) * 2_500,
    completion: step === 0 ? 1_100 : 260,
    reasoning: step === 0 ? 900 : 120,
  }
}

const declaredTools = (body) =>
  (Array.isArray(body?.tools) ? body.tools : [])
    .map((tool) => tool?.function?.name)
    .filter((name) => typeof name === 'string')

export async function startEvalModel({ key, cert, port, programs }) {
  const state = createFakeZaiState({})
  let current = null
  let sequence = 0
  const audits = []

  const answer = (res, body, config) => {
    sequence += 1
    const frames = zaiFrames(body, config, sequence)
    res.writeHead(200, {
      'content-type': 'text/event-stream;charset=UTF-8',
      'x-request-id': `synthetic-turn-eval-${sequence}`,
    })
    res.end(frames.body.join('') + frames.last + frames.done)
  }

  const chat = (res, body) => {
    const tools = declaredTools(body)
    const usage = stepUsage(turnOf(body).steps.length)
    if (tools.includes(AUDIT_TOOL)) {
      const said = JSON.stringify(body.messages ?? []).includes(OVERCLAIM)
      audits.push({ said })
      return answer(res, body, {
        usage: stepUsage(0),
        scenario: 'tools',
        rounds: [
          [
            {
              name: AUDIT_TOOL,
              arguments: {
                findings: said
                  ? [
                      {
                        kind: 'unsourced',
                        quote: OVERCLAIM,
                        evidence: 'Two of the pages the turn named were never read.',
                      },
                    ]
                  : [],
              },
            },
          ],
        ],
      })
    }
    // The CLI's own requests without tools (the title of the session, a compaction).
    if (tools.length === 0 || current === null)
      return answer(res, body, { usage, scenario: 'text', text: 'Задача стенда' })
    const config = programAnswer(current, body)
    return answer(res, body, {
      ...config,
      usage,
      reasoning:
        usage.reasoning > 200
          ? 'Сначала составлю план: какие вопросы, где искать, что войдёт в ответ. '.repeat(6)
          : 'Дальше по плану. ',
    })
  }

  const server = createHttpsServer({ key, cert, minVersion: 'TLSv1.2' }, async (req, res) => {
    try {
      const path = new URL(req.url, 'https://synthetic.invalid').pathname
      if (!isZaiRequest(req) || !CHAT_PATHS.has(path) || req.method !== 'POST')
        return await handleZai(req, res, state)
      if (req.headers.authorization === undefined) {
        req.resume()
        res.writeHead(401, { 'content-type': 'application/json' })
        return res.end(JSON.stringify({ error: { code: '1001', message: 'Synthetic.' } }))
      }
      const chunks = []
      for await (const chunk of req) chunks.push(chunk)
      chat(res, JSON.parse(Buffer.concat(chunks).toString('utf8')))
    } catch (error) {
      if (current) current.broken = `the model failed: ${error?.message ?? error}`
      if (res.headersSent) res.destroy()
      else {
        res.writeHead(400, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ error: { code: '1210', message: 'Synthetic.' } }))
      }
    }
  })
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, '127.0.0.1', resolve)
  })
  return {
    audits,
    /** The program of the next turn, by the id of its request. */
    script(name) {
      current = usableProgram(name, {}, programs)
      return current
    },
    current: () => current,
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections()
        server.close(() => resolve())
      }),
  }
}
