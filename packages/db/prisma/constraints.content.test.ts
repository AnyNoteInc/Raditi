// Hand-written constraints of what a client keeps: scheduled tasks with their runs, reservations
// and notices (docs/plan/82-scheduled-tasks.md, §4.2), artifacts with their blocks, versions and
// exports (docs/plan/88-artifacts.md, Ар11, Ар20; docs/plan/93-artifacts-trim.md, АТ1, АТ2) and the
// trees of published pages (docs/plan/73-pages-sites.md, Дер11–Дер13, §4.2). Runs on a schema with
// every migration applied, when DATABASE_URL is set.
import { randomUUID } from 'node:crypto'

import {
  notificationKinds,
  reasoningEfforts,
  scheduleCreatedVia,
  scheduledRunReasons,
  scheduledRunStatuses,
  scheduledRunTriggers,
  scheduleLeftActions,
  schedulePausedReasons,
} from '@repo/domain'
import { artifactExportFormats } from '@repo/domain/artifacts'
import { Client } from 'pg'
import { beforeAll, describe, expect, it } from 'vitest'

import { scheduleReservationOutcomes } from '../src/scheduled-tasks.ts'
import { uuidv7 } from '../src/uuidv7.ts'
import { suiteSchema, UNIQUE_VIOLATION } from './migrated-schema.ts'

const databaseUrl = process.env.DATABASE_URL
const at = new Date('2026-11-16T09:00:00Z')
const minutes = (count: number) => new Date(at.getTime() + count * 60_000)
type Values = Record<string, unknown>
/** What a refused row differs in from an accepted one, and the constraint that refuses it. */
type Refusal = [what: string, extra: Values, constraint: string]

describe.skipIf(!databaseUrl)('constraints of content', () => {
  const { insert, refuses, query } = suiteSchema(databaseUrl, 'constraints_content')
  const workspaceId = randomUUID()
  const userId = randomUUID()
  // A chat: its id is a UUID of version 7 (tasks_chat_id_check).
  const taskId = uuidv7()
  const scheduleId = uuidv7()

  const scheduledTask = (extra: Values = {}): Values => ({
    id: uuidv7(),
    workspace_id: workspaceId,
    created_by_id: userId,
    name: 'Курс валют',
    instructions: 'Пришли курс доллара по ЦБ на сегодня',
    effort: 'low',
    triggers: JSON.stringify([{ kind: 'weekdays', time: '09:00' }]),
    timezone: 'Europe/Moscow',
    next_run_at: minutes(21 * 60),
    created_via: 'manual',
    updated_at: at,
    ...extra,
  })

  /** A run of the shared task; one row per moment and kind, so a kept one names its `due_at`. */
  const run = (extra: Values = {}): Values => ({
    id: uuidv7(),
    scheduled_task_id: scheduleId,
    due_at: at,
    trigger: 'schedule',
    status: 'pending',
    name: 'Курс валют',
    instructions: 'Пришли курс доллара по ЦБ на сегодня',
    effort: 'low',
    ...extra,
  })

  beforeAll(async () => {
    await insert('users', {
      id: userId,
      name: 'Анна',
      email: `${userId}@example.test`,
      updated_at: at,
    })
    await insert('workspaces', {
      id: workspaceId,
      name: 'Synthetic workspace',
      data_class: 'synthetic',
      updated_at: at,
    })
    await insert('tasks', { id: taskId, workspace_id: workspaceId, updated_at: at })
    await insert('scheduled_tasks', scheduledTask({ id: scheduleId }))
  })

  describe('scheduled tasks', () => {
    // The first list of a CHECK is its values; scheduled_tasks_created_via_check goes on to bind
    // the template and the chat to two of them.
    it.each<[table: string, constraint: string, values: readonly string[]]>([
      ['scheduled_tasks', 'scheduled_tasks_effort_check', reasoningEfforts],
      ['scheduled_tasks', 'scheduled_tasks_paused_reason_check', schedulePausedReasons],
      ['scheduled_tasks', 'scheduled_tasks_last_refusal_reason_check', scheduledRunReasons],
      ['scheduled_tasks', 'scheduled_tasks_created_via_check', scheduleCreatedVia],
      ['scheduled_runs', 'scheduled_runs_trigger_check', scheduledRunTriggers],
      ['scheduled_runs', 'scheduled_runs_status_check', scheduledRunStatuses],
      ['scheduled_runs', 'scheduled_runs_reason_check', scheduledRunReasons],
      ['scheduled_runs', 'scheduled_runs_effort_check', reasoningEfforts],
      ['schedule_reservations', 'schedule_reservations_kind_check', scheduleLeftActions],
      ['schedule_reservations', 'schedule_reservations_outcome_check', scheduleReservationOutcomes],
      ['chat_notifications', 'chat_notifications_kind_check', notificationKinds],
    ])('lists in %s.%s exactly the values of the domain', async (table, constraint, values) => {
      const { rows } = await query<{ definition: string }>(
        `SELECT pg_get_constraintdef(c.oid) AS definition FROM pg_constraint c
         WHERE c.conname = $1 AND c.conrelid = $2::regclass`,
        [constraint, table],
      )
      const list = /ARRAY\[([^\]]*)\]/.exec(rows[0]?.definition ?? '')?.[1] ?? ''
      expect([...list.matchAll(/'([a-z_]+)'::/g)].map((match) => match[1])).toEqual([...values])
    })

    it('binds a task and a run to a project, which a purge leaves them without (ПР19)', async () => {
      const { rows } = await query(
        `SELECT c.table_name, r.delete_rule
         FROM information_schema.referential_constraints r
         JOIN information_schema.table_constraints c
           ON c.constraint_name = r.constraint_name AND c.constraint_schema = r.constraint_schema
         WHERE r.constraint_schema = current_schema()
           AND r.constraint_name IN ('scheduled_tasks_project_id_fkey', 'scheduled_runs_project_id_fkey')
         ORDER BY c.table_name`,
      )
      expect(rows).toEqual([
        { table_name: 'scheduled_runs', delete_rule: 'SET NULL' },
        { table_name: 'scheduled_tasks', delete_rule: 'SET NULL' },
      ])
    })

    it('takes a task that is on with its due moment, and one without («Только вручную»)', async () => {
      await insert('scheduled_tasks', scheduledTask())
      await insert('scheduled_tasks', scheduledTask({ triggers: '[]', next_run_at: null }))
    })

    it.each<Refusal>([
      ['off with a due moment', { enabled: false }, 'scheduled_tasks_next_run_check'],
      ['stopped while on', { paused_reason: 'completed' }, 'scheduled_tasks_paused_check'],
      [
        'stopped for a reason the domain does not know',
        { enabled: false, next_run_at: null, paused_reason: 'done' },
        'scheduled_tasks_paused_reason_check',
      ],
      ['deleted while on', { deleted_at: at }, 'scheduled_tasks_deleted_check'],
      [
        'made by hand that names a template',
        { template_slug: 'currency-rates' },
        'scheduled_tasks_created_via_check',
      ],
      [
        'made by hand that names a chat',
        { source_task_id: taskId },
        'scheduled_tasks_created_via_check',
      ],
      [
        'of an effort the domain does not know',
        { effort: 'medium' },
        'scheduled_tasks_effort_check',
      ],
      [
        'of six triggers',
        { triggers: JSON.stringify(Array<object>(6).fill({ kind: 'daily', time: '09:00' })) },
        'scheduled_tasks_triggers_check',
      ],
      ['in a zone given as an offset', { timezone: '+03:00' }, 'scheduled_tasks_timezone_check'],
      ['without a name', { name: '' }, 'scheduled_tasks_name_check'],
    ])('refuses a task %s', (_, extra, constraint) =>
      refuses(() => insert('scheduled_tasks', scheduledTask(extra)), constraint),
    )

    it('takes one run per moment and kind, and a row of missed moments with its end', async () => {
      await insert('scheduled_runs', run())
      // A second claim of the moment writes nothing.
      await refuses(
        () => insert('scheduled_runs', run()),
        'scheduled_runs_scheduled_task_id_due_at_trigger_key',
        UNIQUE_VIOLATION,
      )
      await insert('scheduled_runs', run({ trigger: 'manual' }))
      await insert(
        'scheduled_runs',
        run({
          due_at: minutes(300),
          status: 'skipped',
          reason: 'missed',
          missed_count: 3,
          missed_until: minutes(320),
        }),
      )
    })

    // A chat exactly when started, a reason exactly when refused or skipped; missed moments and
    // the end of their gap only on a row of missed runs, the end not before the first moment.
    it.each<Refusal>([
      ['started without its chat', { status: 'started' }, 'scheduled_runs_task_check'],
      ['refused without a reason', { status: 'refused' }, 'scheduled_runs_outcome_check'],
      ['pending with a reason', { reason: 'platform' }, 'scheduled_runs_outcome_check'],
      // No reason is not «missed»: NULL does not pass.
      [
        'of missed moments without a reason',
        { missed_count: 2 },
        'scheduled_runs_missed_count_check',
      ],
      [
        'of missed moments skipped for another reason',
        { status: 'skipped', reason: 'previous_running', missed_count: 2 },
        'scheduled_runs_missed_count_check',
      ],
      [
        'with the end of a gap it is not',
        { status: 'skipped', reason: 'previous_running', missed_until: minutes(60) },
        'scheduled_runs_missed_until_check',
      ],
      [
        'of a gap that ends before its first moment',
        { status: 'skipped', reason: 'missed', missed_count: 2, missed_until: minutes(59) },
        'scheduled_runs_missed_until_check',
      ],
      [
        'of a trigger the domain does not know',
        { trigger: 'cron' },
        'scheduled_runs_trigger_check',
      ],
    ])('refuses a run %s', (_, extra, constraint) =>
      refuses(() => insert('scheduled_runs', run({ due_at: minutes(60), ...extra })), constraint),
    )

    describe('reservations of a change', () => {
      const reservation = (extra: Values = {}): Values => ({
        id: uuidv7(),
        workspace_id: workspaceId,
        task_id: taskId,
        turn_no: 1,
        kind: 'create',
        payload: JSON.stringify({ name: 'Новое' }),
        ...extra,
      })

      it('takes one to create a task, and a closed one with the task it made', async () => {
        await insert('schedule_reservations', reservation())
        await insert(
          'schedule_reservations',
          reservation({ schedule_id: scheduleId, outcome: 'done', closed_at: at }),
        )
      })

      it.each<Refusal>([
        ['to update no task', { kind: 'update' }, 'schedule_reservations_schedule_check'],
        [
          'to create that names a task before it is done',
          { schedule_id: scheduleId },
          'schedule_reservations_schedule_check',
        ],
        [
          'closed without its moment',
          { outcome: 'refused' },
          'schedule_reservations_outcome_check',
        ],
        ['whose payload is no object', { payload: '[1]' }, 'schedule_reservations_payload_check'],
        ['of a turn before the first', { turn_no: 0 }, 'schedule_reservations_turn_no_check'],
      ])('refuses one %s', (_, extra, constraint) =>
        refuses(() => insert('schedule_reservations', reservation(extra)), constraint),
      )
    })

    describe('notices', () => {
      const notice = (extra: Values): Values => ({ id: randomUUID(), user_id: userId, ...extra })

      it('takes two notices of a chat and a kind that carry no pass', async () => {
        await insert('chat_notifications', notice({ task_id: taskId, kind: 'answered' }))
        await insert('chat_notifications', notice({ task_id: taskId, kind: 'answered' }))
      })

      it('holds a notice of a chat or of a task, one of a kind per pass and per run', async () => {
        const runId = uuidv7()
        await insert('scheduled_runs', run({ id: runId, due_at: minutes(45 * 60) }))
        // A run that did not start: no chat, the task and its run.
        const notStarted = { kind: 'not_started', scheduled_task_id: scheduleId }
        await insert('chat_notifications', notice({ ...notStarted, scheduled_run_id: runId }))
        await refuses(
          () => insert('chat_notifications', notice({ ...notStarted, scheduled_run_id: runId })),
          'chat_notifications_run_key',
          UNIQUE_VIOLATION,
        )
        // A pass of a chat needs the chat.
        await refuses(
          () =>
            insert(
              'chat_notifications',
              notice({ kind: 'answered', scheduled_task_id: scheduleId }),
            ),
          'chat_notifications_target_check',
        )
        await refuses(
          () => insert('chat_notifications', notice({ kind: 'paused' })),
          'chat_notifications_target_check',
        )
        await refuses(
          () =>
            insert(
              'chat_notifications',
              notice({ task_id: taskId, kind: 'answered', scheduled_run_id: runId }),
            ),
          'chat_notifications_run_check',
        )
        await refuses(
          () =>
            insert('chat_notifications', notice({ task_id: taskId, kind: 'ready', attempt: 1 })),
          'chat_notifications_pass_check',
        )
        const pass = { task_id: taskId, kind: 'ready', attempt: 1, turn_no: 2 }
        await insert('chat_notifications', notice(pass))
        await refuses(
          () => insert('chat_notifications', notice(pass)),
          'chat_notifications_pass_key',
          UNIQUE_VIOLATION,
        )
        await insert('chat_notifications', notice({ ...pass, turn_no: 3 }))
        await refuses(
          () => insert('chat_notifications', notice({ task_id: taskId, kind: 'gone' })),
          'chat_notifications_kind_check',
        )
      })
    })

    it('takes a zone of the client by its name, and the key of a browser', async () => {
      const zone = (timezone: string) =>
        query('UPDATE users SET timezone = $1 WHERE id = $2', [timezone, userId])
      await zone('Asia/Novosibirsk')
      await refuses(() => zone('+03:00'), 'users_timezone_check')
      await insert('push_subscriptions', {
        id: randomUUID(),
        user_id: userId,
        endpoint: 'https://fcm.googleapis.com/fcm/send/abc',
        p256dh: 'key',
        auth: 'auth',
        vapid_key: 'B'.repeat(87),
      })
    })
  })

  describe('artifacts', () => {
    const artifactId = randomUUID()
    const artifact = (id: string): Values => ({
      id,
      workspace_id: workspaceId,
      owner_user_id: userId,
      task_id: taskId,
      title: 'Прайс',
      updated_at: at,
    })

    /** A block a person wrote: no turn, and no heading, which only a section has. */
    const block = (extra: Values = {}): Values => ({
      id: randomUUID(),
      document_id: artifactId,
      section_key: randomUUID().slice(0, 8),
      position: 9,
      intent: '',
      state: 'written',
      block_kind: 'html',
      rank: '00ai',
      content: '<p>x</p>',
      written_by_user_id: userId,
      rev: 1,
      ...extra,
    })

    const version = (no: number, sizeBytes: number): Values => ({
      id: randomUUID(),
      document_id: artifactId,
      no,
      size_bytes: sizeBytes,
      sha256: 'a'.repeat(64),
    })

    beforeAll(async () => {
      await insert('chat_documents', artifact(artifactId))
    })

    it('lets a person write a block', async () => {
      await insert('chat_document_sections', block())
    })

    it.each<[what: string, extra: Values]>([
      [
        'written by a person and by a turn at once',
        { block_kind: 'section', heading: 'Т', written_task_id: taskId, written_turn: 1 },
      ],
      ['with a heading that is no section', { heading: 'Т' }],
      ['of a rank that ends with «0»', { rank: 'a0' }],
      ['held by a person it does not name', { lease_holder: 'human', lease_until: at }],
    ])('refuses a block %s', (_, extra) =>
      refuses(() => insert('chat_document_sections', block(extra)), 'chat_document_sections_check'),
    )

    it('takes a version of up to 2 MiB', async () => {
      await insert('chat_document_versions', version(1, 2_097_152))
      await refuses(
        () => insert('chat_document_versions', version(2, 2_097_153)),
        'chat_document_versions_check',
      )
    })

    it('refuses an artifact in the trash that nobody put there', () =>
      refuses(
        () => query('UPDATE chat_documents SET deleted_at = now() WHERE id = $1', [artifactId]),
        'chat_documents_artifact_check',
      ))

    // The trigger artifact_ops_signal: a reader of the journal learns which artifact to read again.
    it('notifies raditi_artifact once per artifact and statement, with the id alone', async () => {
      const otherId = randomUUID()
      await insert('chat_documents', artifact(otherId))
      const listener = new Client({ connectionString: databaseUrl })
      await listener.connect()
      const heard: string[] = []
      listener.on('notification', (message) => {
        if (message.channel === 'raditi_artifact') heard.push(message.payload ?? '')
      })
      try {
        await listener.query('LISTEN raditi_artifact')
        await query(
          `INSERT INTO artifact_ops (artifact_id, seq, actor, user_id, kind, result)
           VALUES ($1, 1, 'user', $2, 'title', 'applied'), ($1, 2, 'user', $2, 'title', 'applied'),
                  ($3, 1, 'user', $2, 'title', 'applied')`,
          [artifactId, userId, otherId],
        )
        await new Promise((resolve) => setTimeout(resolve, 300))
        const own = heard.filter((payload) => payload === artifactId || payload === otherId)
        expect(own.sort()).toEqual([artifactId, otherId].sort())
      } finally {
        await listener.end()
      }
    })

    const exported = (format: string): Values => ({
      id: uuidv7(),
      artifact_id: artifactId,
      user_id: userId,
      format,
    })

    it.each(artifactExportFormats)('takes an export as %s', async (format) => {
      await insert('artifact_exports', exported(format))
    })

    it('refuses an export in a format that is no longer made', () =>
      refuses(() => insert('artifact_exports', exported('xlsx')), 'artifact_exports_format_check'))
  })

  describe('trees of pages', () => {
    const treeId = randomUUID()
    const homeId = randomUUID()

    /** The home page of the site unless `extra` puts it under one. */
    const page = (extra: Values = {}): Values => ({
      id: randomUUID(),
      workspace_id: workspaceId,
      task_id: taskId,
      tree_id: treeId,
      kind: 'html',
      title: 'Страница',
      state: 'live',
      current_version: 1,
      path: '/',
      updated_at: at,
      ...extra,
    })
    const child = { parent_id: homeId, segment: 'uslugi', path: '/uslugi' }

    beforeAll(async () => {
      await insert('page_trees', {
        id: treeId,
        workspace_id: workspaceId,
        slug: 'a'.repeat(26),
        created_task_id: taskId,
        updated_at: at,
      })
      await insert('pages', page({ id: homeId }))
    })

    // A page under the home page needs its parent, a segment and the path they make.
    it.each<[what: string, extra: Values]>([
      ['off the home page without a parent and a segment', { path: '/uslugi' }],
      ['whose path is not its segment', { ...child, path: '/Uslugi' }],
    ])('refuses a page %s', (_, extra) =>
      refuses(() => insert('pages', page(extra)), 'pages_tree_check'),
    )

    it('holds a site to one page at a path, and so to one home page', async () => {
      // A second home page stands at the path of the first, and the index of paths is asked
      // before pages_tree_home_key: that one never gets to name itself.
      await refuses(() => insert('pages', page()), 'pages_tree_path_key', UNIQUE_VIOLATION)
      const { rows } = await query(
        `SELECT indisunique AS "unique", pg_get_indexdef(indexrelid, 1, true) AS "column",
                pg_get_expr(indpred, indrelid) AS "where"
         FROM pg_index WHERE indexrelid = 'pages_tree_home_key'::regclass`,
      )
      expect(rows).toEqual([
        {
          unique: true,
          column: 'tree_id',
          where: '((parent_id IS NULL) AND (deleted_at IS NULL))',
        },
      ])
      await insert('pages', page(child))
      await refuses(() => insert('pages', page(child)), 'pages_tree_path_key', UNIQUE_VIOLATION)
    })

    it('refuses a redirect from the home page', () =>
      refuses(
        () => insert('page_redirects', { tree_id: treeId, from_path: '/', page_id: homeId }),
        'page_redirects_check',
      ))
  })
})
