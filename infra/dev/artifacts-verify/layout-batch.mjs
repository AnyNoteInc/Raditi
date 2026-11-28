// `artifact_layout` with a batch of frames on a deck of 22 slides (docs/plan/101-harness-reliability.md,
// С7, ОН6), part of `pnpm verify:artifacts` (`--only layout`). The deck of the prod chat 01a22142 had
// 22 slides: here the 7 of the template and 15 the agent writes, one of them too tall. Through mcp
// onto the renderer of apps/browser with its 2 containers, as production has them:
// - `frames: 'all'` — a result a frame in the order of the deck, a clean one without words, the tall
//   one with its report; no frame started after `layoutBatchStartMs`, the call within the 60 s of an
//   MCP call of the CLI; the frames not reached come back as `unchecked` with `next` and are sent again;
// - `checksLeft` — clamp(2 × 22, 20, 120) = 44 less one a render, exactly;
// - a frame unchanged since its check in this turn is not drawn again and spends nothing; an edited
//   one is drawn again and spends one;
// - the rows of `artifact_layout_checks`: one a frame of the turn, its key, outcome and problems;
// - refusals (frame with frames, a frame not of the deck) spend nothing; the budget spent leaves the
//   rest `unchecked` with the words to name them in client_message.

import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'

function memoryBucket() {
  const objects = new Map()
  return {
    async put(_bucket, key, body) {
      objects.set(key, Buffer.from(body))
    },
    async delete(_bucket, key) {
      objects.delete(key)
    },
    async exists(_bucket, key) {
      return objects.has(key)
    },
    async get(_bucket, key) {
      const bytes = objects.get(key)
      return bytes === undefined
        ? null
        : (async function* () {
            yield bytes
          })()
    },
  }
}

/** The MCP call of OpenCode waits this long (packages/agent-drivers, opencode.ts). */
const MCP_CALL_MS = 60_000
const SLIDES = 22

export async function layoutBatchOnChromium({ root, databaseUrl, check }) {
  const dbModule = await import(resolve(root, 'packages/db/src/index.ts'))
  const { uuidv7 } = await import(resolve(root, 'packages/db/src/uuidv7.ts'))
  const domain = await import(resolve(root, 'packages/domain/src/artifacts/index.ts'))
  const { createPlaywrightFrameRenderer } = await import(
    resolve(root, 'packages/browser-providers/src/render/index.ts')
  )
  const { RenderPool } = await import(resolve(root, 'apps/browser/src/render/render-pool.ts'))
  const { RenderService } = await import(resolve(root, 'apps/browser/src/render/render-service.ts'))
  const { McpArtifactsService } = await import(
    resolve(root, 'apps/mcp/src/artifacts/artifacts-service.ts')
  )
  const { postgresArtifactsStore } = await import(
    resolve(root, 'apps/mcp/src/artifacts/artifacts-store.ts')
  )
  const { createGalleryArtifact } = await import(
    resolve(root, 'packages/trpc/src/services/artifacts/gallery.ts')
  )
  const { chromium } = (
    await import(
      resolve(
        root,
        'node_modules/.pnpm/playwright-core@1.63.0/node_modules/playwright-core/index.js',
      )
    )
  ).default
  const limits = domain.artifactRenderLimits
  const executablePath = [
    chromium.executablePath(),
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ].find((path) => existsSync(path))
  const db = dbModule.createPrismaClient({ databaseUrl, log: [] })
  // Production: 2 render containers (apps/browser render.module.ts, RENDER_CONTAINERS).
  const pool = new RenderPool({
    runtime: null,
    local: true,
    containers: 2,
    create: (target) =>
      createPlaywrightFrameRenderer(
        'launch' in target && executablePath ? { ...target, executablePath } : target,
      ),
  })
  try {
    const renderer = new RenderService({ db, files: memoryBucket(), pool })
    const user = await db.user.create({
      data: { name: 'Synthetic', email: `${randomUUID()}@example.test` },
    })
    const workspace = await db.workspace.create({
      data: { name: 'Synthetic layout', dataClass: 'synthetic', createdById: user.id },
    })
    await db.member.create({ data: { workspaceId: workspace.id, userId: user.id, role: 'owner' } })
    const deck = await createGalleryArtifact(db, {
      userId: user.id,
      appEnv: 'development',
      kind: 'slides',
      title: 'Тренды ИИ',
      projectId: null,
      templateId: 'company-deck',
    })
    const taskId = (
      await db.task.create({
        data: { id: uuidv7(), workspaceId: workspace.id, createdById: user.id, status: 'running' },
        select: { id: true },
      })
    ).id
    await dbModule.attachMentionedArtifacts(db, { taskId, artifactIds: [deck.id] })
    // Every render the tools ask for, with the time it started; `batchStart` — the first reading of
    // the clock in a call, the moment the service measures its start bound from.
    let renders = []
    let batchStart = null
    const tools = new McpArtifactsService({
      store: postgresArtifactsStore(db),
      now: () => {
        const at = Date.now()
        batchStart ??= at
        return at
      },
      render: (request) => {
        renders.push({ frame: request.frame, at: Date.now() })
        return renderer.render(request)
      },
    })
    const scope = {
      keyId: randomUUID(),
      taskId,
      workspaceId: workspace.id,
      sessionId: 'synthetic',
      turn: 1,
      firstEpoch: 1,
      epoch: 1,
      requirements: { repository: false, browser: false },
    }

    // The agent adds 15 slides after the template's 7: one op of the frame, one of its HTML.
    const person = { kind: 'user', userId: user.id }
    const template = (
      await dbModule.readArtifact(db, { artifactId: deck.id, actor: person })
    ).blocks.filter((block) => block.kind === 'frame' && block.parent === null)
    const added = SLIDES - template.length
    const tallKey = 'topic-9'
    const ops = []
    let after = template.at(-1).key
    for (let at = 1; at <= added; at += 1) {
      const key = `topic-${at}`
      const body =
        key === tallKey
          ? `<ul>${Array.from({ length: 30 }, (_, n) => `<li>Пункт ${n + 1}</li>`).join('')}</ul>`
          : `<p>Тема ${at}: что изменилось за год и что это значит для малого бизнеса.</p>`
      ops.push(
        { op: 'insert', block: key, after, kind: 'frame', props: { name: `Тема ${at}` } },
        {
          op: 'insert',
          block: `${key}-html`,
          after: null,
          parent: key,
          kind: 'html',
          content: `<section class="slide"${key === tallKey ? ' style="height:auto"' : ''}><h2>Тема ${at}</h2>${body}</section>`,
        },
      )
      after = key
    }
    const wrote = await tools.edit(scope, {
      artifactId: deck.id,
      opId: `deck-${randomUUID()}`,
      ops,
    })
    check(`the agent writes ${added} slides in one call`, wrote.ok, JSON.stringify(wrote))
    const keys = (
      await dbModule.readArtifact(db, {
        artifactId: deck.id,
        actor: { kind: 'agent', taskId, turnNo: 1 },
      })
    ).blocks
      .filter((block) => block.kind === 'frame' && block.parent === null)
      .map((block) => block.key)
    check(`the deck has ${SLIDES} slides`, keys.length === SLIDES, String(keys.length))
    const budget = domain.artifactLayoutBudget(SLIDES)
    check('the budget of a deck of 22 slides is 44 checks', budget === 44, String(budget))

    // Refusals spend nothing.
    const both = await tools.layout(scope, {
      artifactId: deck.id,
      frame: keys[0],
      frames: [keys[1]],
    })
    const stranger = await tools.layout(scope, {
      artifactId: deck.id,
      frames: [keys[0], 'no-such-slide'],
    })
    check(
      'frame with frames, and a frame not of the deck, are refused before any render',
      !both.ok &&
        both.code === 'ARTIFACT_OP_INVALID' &&
        !stranger.ok &&
        stranger.code === 'ARTIFACT_OP_INVALID' &&
        /no-such-slide/.test(stranger.message) &&
        renders.length === 0,
      JSON.stringify([both, stranger]).slice(0, 400),
    )

    // `frames: 'all'`: as many as the call has time for, the rest sent again.
    const calls = []
    let left = budget
    let asked = 'all'
    let drawnTotal = 0
    const results = new Map()
    for (let call = 0; call < 6 && asked !== null; call += 1) {
      renders = []
      batchStart = null
      const started = Date.now()
      const answer = await tools.layout(scope, { artifactId: deck.id, frames: asked })
      const ms = Date.now() - started
      if (!answer.ok) throw new Error(`FAIL artifact_layout frames: ${JSON.stringify(answer)}`)
      const value = answer.value
      // From the service's own start: a render is recorded after its check of the budget is taken
      // (a write to PostgreSQL), hence the 250 ms of slack.
      const lastStart =
        renders.length === 0 ? 0 : Math.max(...renders.map((r) => r.at - (batchStart ?? started)))
      calls.push({ ms, drawn: renders.length, lastStart, left: value.checksLeft })
      process.stdout.write(
        `[artifacts] artifact_layout frames ${asked === 'all' ? 'all' : asked.length}: ${renders.length} drawn in ${ms} ms, last started at ${lastStart} ms, checksLeft ${value.checksLeft}${value.unchecked ? `, ${value.unchecked.length} unchecked` : ''}\n`,
      )
      const expected = asked === 'all' ? keys : asked
      check(
        `call ${call + 1}: a result a drawn frame in the order asked, the rest unchecked with next`,
        value.frames.length === renders.length &&
          value.frames.every((result, at) => {
            const order = expected.filter((key) => value.frames.some((r) => r.frame === key))
            return result.frame === order[at]
          }) &&
          value.frames.length + (value.unchecked?.length ?? 0) === expected.length &&
          (value.unchecked === undefined ||
            /ran out of time.*call again with frames/.test(value.next)),
        JSON.stringify(value).slice(0, 600),
      )
      check(
        `call ${call + 1}: no frame started after ${limits.layoutBatchStartMs} ms, the call within the ${MCP_CALL_MS / 1000} s of an MCP call`,
        lastStart <= limits.layoutBatchStartMs + 250 && ms < MCP_CALL_MS,
        `${lastStart} ms, ${ms} ms`,
      )
      check(
        `call ${call + 1}: checksLeft is the budget less one a render`,
        value.checksLeft === left - renders.length,
        `${value.checksLeft} after ${renders.length} from ${left}`,
      )
      left = value.checksLeft
      drawnTotal += renders.length
      for (const result of value.frames) results.set(result.frame, result)
      asked = value.unchecked ?? null
      if (renders.length === 0) break
    }
    check(
      `every slide of the 22 is checked, once each (${calls.length} calls)`,
      results.size === SLIDES && drawnTotal === SLIDES && left === budget - SLIDES,
      `${results.size} results, ${drawnTotal} renders, ${left} left`,
    )
    const tall = results.get(tallKey)
    const clean = keys.filter((key) => key !== tallKey).map((key) => results.get(key))
    check(
      'the tall slide has its problems and report; every other slide is clean, without words',
      tall?.problems > 0 &&
        /^The slide is \d+ px tall, over its 720/.test(tall.report ?? '') &&
        clean.every((result) => result.problems === 0 && result.report === undefined),
      JSON.stringify([tall, clean.find((r) => r.problems !== 0 || r.report)]).slice(0, 600),
    )

    // The rows of the turn: one a slide, its key and outcome; no text.
    const rows = await db.artifactLayoutCheck.findMany({
      where: { taskId, turnNo: 1, artifactId: deck.id },
    })
    const rowOf = new Map(rows.map((row) => [row.frame, row]))
    check(
      'artifact_layout_checks has a row a slide: its key, outcome and problems',
      rows.length === SLIDES &&
        keys.every((key) => {
          const row = rowOf.get(key)
          const want = results.get(key)
          return (
            row?.thumbKey.length === 26 &&
            row.problems === want.problems &&
            row.outcome === (want.problems > 0 ? 'problems' : 'ok')
          )
        }),
      JSON.stringify(rows.slice(0, 2)),
    )

    // Nothing changed: `all` again draws nothing and spends nothing.
    renders = []
    let started = Date.now()
    const again = await tools.layout(scope, { artifactId: deck.id, frames: 'all' })
    let ms = Date.now() - started
    check(
      'frames all again: every slide unchanged, nothing drawn, no check spent',
      again.ok &&
        renders.length === 0 &&
        again.value.frames.length === SLIDES &&
        again.value.frames.every(
          (result) =>
            result.unchanged === true && result.problems === results.get(result.frame).problems,
        ) &&
        again.value.checksLeft === left &&
        again.value.unchecked === undefined,
      JSON.stringify(again).slice(0, 400),
    )
    check('an unchanged batch answers within a second', ms < 1000, `${ms} ms`)
    const single = await tools.layout(scope, { artifactId: deck.id, frame: keys[3] })
    check(
      'one unchanged frame by frame: its report stands, no check spent',
      single.ok &&
        single.value.unchanged === true &&
        single.value.checksLeft === left &&
        renders.length === 0,
      JSON.stringify(single).slice(0, 300),
    )

    // The agent edits one slide: a list of two draws only it and spends one.
    const edited = 'topic-2'
    const before = rowOf.get(edited)
    const edit = await tools.edit(scope, {
      artifactId: deck.id,
      opId: `edit-${randomUUID()}`,
      ops: [
        { op: 'edit', block: `${edited}-html`, find: 'Тема 2:', replace: 'Тема 2 (уточнено):' },
      ],
    })
    check('the agent edits one slide', edit.ok, JSON.stringify(edit))
    renders = []
    started = Date.now()
    const list = await tools.layout(scope, { artifactId: deck.id, frames: [edited, 'topic-3'] })
    ms = Date.now() - started
    const after2 = await db.artifactLayoutCheck.findUnique({
      where: {
        taskId_turnNo_artifactId_frame: { taskId, turnNo: 1, artifactId: deck.id, frame: edited },
      },
    })
    check(
      'frames [edited, unchanged]: only the edited one drawn, one check spent, its row re-keyed',
      list.ok &&
        renders.length === 1 &&
        renders[0].frame === edited &&
        list.value.frames[0]?.frame === edited &&
        list.value.frames[0].unchanged === undefined &&
        list.value.frames[0].problems === 0 &&
        list.value.frames[1]?.frame === 'topic-3' &&
        list.value.frames[1].unchanged === true &&
        list.value.checksLeft === left - 1 &&
        after2.thumbKey !== before.thumbKey &&
        after2.checkedAt > before.checkedAt,
      JSON.stringify(list).slice(0, 400),
    )
    process.stdout.write(`[artifacts] artifact_layout frames [edited, unchanged]: ${ms} ms\n`)
    left -= 1

    // `detail` draws again whatever changed or not, until the budget is spent.
    let spent = null
    let detailRenders = 0
    for (let call = 0; call < 8 && spent === null; call += 1) {
      renders = []
      const answer = await tools.layout(scope, { artifactId: deck.id, frames: 'all', detail: true })
      if (!answer.ok) throw new Error(`FAIL artifact_layout detail: ${JSON.stringify(answer)}`)
      detailRenders += renders.length
      check(
        `detail call ${call + 1}: checksLeft is the budget less one a render`,
        answer.value.checksLeft === Math.max(0, left - renders.length),
        `${answer.value.checksLeft} after ${renders.length} from ${left}`,
      )
      left = answer.value.checksLeft
      if (/layout checks of this turn are used/.test(answer.value.next ?? '')) spent = answer.value
    }
    check(
      `the budget spent: ${budget} renders in all, checksLeft 0, the rest unchecked with words for client_message`,
      spent !== null &&
        spent.checksLeft === 0 &&
        spent.unchecked.length > 0 &&
        new RegExp(`All ${budget} layout checks of this turn are used.*client_message`).test(
          spent.next,
        ) &&
        SLIDES + 1 + detailRenders === budget,
      JSON.stringify(spent ?? {}).slice(0, 400),
    )
    renders = []
    const refused = await tools.layout(scope, { artifactId: deck.id, frame: keys[5], detail: true })
    check(
      'one frame after the budget is spent: refused with the number, nothing drawn',
      !refused.ok &&
        refused.code === 'ARTIFACT_LIMIT' &&
        refused.message.includes(`All ${budget} layout checks`) &&
        renders.length === 0,
      JSON.stringify(refused).slice(0, 300),
    )
    const unchangedAfter = await tools.layout(scope, { artifactId: deck.id, frames: [keys[5]] })
    check(
      'an unchanged frame still answers after the budget is spent',
      unchangedAfter.ok &&
        unchangedAfter.value.frames[0]?.unchanged === true &&
        unchangedAfter.value.checksLeft === 0,
      JSON.stringify(unchangedAfter).slice(0, 300),
    )
    // A slow renderer (as in containers under gVisor): a clock that runs 6 s a render stops the
    // batch at its start bound; the rest comes back as unchecked with next and is sent again. A
    // new turn: its own budget and rows.
    let skew = 0
    let slowRenders = []
    const slow = new McpArtifactsService({
      store: postgresArtifactsStore(db),
      now: () => Date.now() + skew,
      render: async (request) => {
        slowRenders.push(request.frame)
        const answer = await renderer.render(request)
        skew += 6000
        return answer
      },
    })
    const turn2 = { ...scope, turn: 2 }
    let rest = 'all'
    let slowLeft = budget
    const slowCalls = []
    for (let call = 0; call < 12 && rest !== null; call += 1) {
      slowRenders = []
      const answer = await slow.layout(turn2, { artifactId: deck.id, frames: rest })
      if (!answer.ok) throw new Error(`FAIL slow artifact_layout: ${JSON.stringify(answer)}`)
      const value = answer.value
      slowCalls.push(slowRenders.length)
      const asked = rest === 'all' ? keys : rest
      const unreached = asked.filter((key) => !value.frames.some((r) => r.frame === key))
      check(
        `slow call ${call + 1}: ${slowRenders.length} drawn, the rest unchecked in order with next, checksLeft exact`,
        slowRenders.length > 0 &&
          slowRenders.length <=
            Math.ceil(limits.layoutBatchStartMs / 6000) + limits.layoutBatchParallel &&
          value.checksLeft === slowLeft - slowRenders.length &&
          (unreached.length === 0
            ? value.unchecked === undefined
            : JSON.stringify(value.unchecked) === JSON.stringify(unreached) &&
              /ran out of time.*call again with frames/.test(value.next)),
        JSON.stringify(value).slice(0, 500),
      )
      slowLeft = value.checksLeft
      rest = value.unchecked ?? null
    }
    const slowRows = await db.artifactLayoutCheck.count({
      where: { taskId, turnNo: 2, artifactId: deck.id },
    })
    check(
      `a slow renderer: the 22 slides in ${slowCalls.length} calls (${slowCalls.join('+')}), 22 checks spent, a row a slide of the new turn`,
      rest === null &&
        slowCalls.length > 1 &&
        slowCalls.reduce((a, b) => a + b, 0) === SLIDES &&
        slowLeft === budget - SLIDES &&
        slowRows === SLIDES,
      `${slowCalls.join('+')}, ${slowLeft} left, ${slowRows} rows`,
    )

    const timing = calls.map((c) => `${c.drawn} in ${c.ms} ms`).join('; ')
    process.stdout.write(`[artifacts] 22 slides by frames all: ${timing}\n`)
  } finally {
    await pool.close()
    await db.$disconnect()
  }
}
