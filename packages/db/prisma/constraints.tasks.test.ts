// Constraints of a user, a chat and what hangs on it, on the schema with every migration applied: the id
// and the requirements of a task, its attachments, browser sessions, their stream tickets and
// checkpoints (docs/plan/57-browser-tasks.md, §3.4), the lease and the turn assignments scoped by
// the id of the chat (docs/plan/61-chats-first.md, §5.1; docs/plan/83-remove-projects.md, БП6),
// and projects (docs/plan/84-projects.md, 84.3). `public` is never touched.
import { createHash, randomUUID } from 'node:crypto'

import { browserHelpReasons } from '@repo/domain'
import { beforeAll, describe, expect, it } from 'vitest'

import { uuidv7 } from '../src/uuidv7.ts'
import {
  FOREIGN_KEY_VIOLATION,
  NOT_NULL_VIOLATION,
  suiteSchema,
  UNIQUE_VIOLATION,
} from './migrated-schema.ts'

const databaseUrl = process.env.DATABASE_URL
const at = new Date('2026-10-22T12:00:00Z')
const later = new Date('2026-10-22T16:00:00Z')
const STRING_TOO_LONG = '22001'
type Values = Record<string, unknown>

describe.skipIf(!databaseUrl)('constraints of tasks', () => {
  const { insert, refuses, query } = suiteSchema(databaseUrl, 'constraints_tasks')
  /** `chat` is the task of the rows that need one and write nothing an open session would meet. */
  const ids = { user: randomUUID(), workspace: randomUUID(), other: randomUUID(), chat: uuidv7() }

  /** A UUID of the given version. */
  const uuidOf = (version: number) => {
    const id = randomUUID()
    return `${id.slice(0, 14)}${version}${id.slice(15)}`
  }

  const chat = (extra: Values = {}) =>
    insert('tasks', { id: uuidv7(), workspace_id: ids.workspace, updated_at: at, ...extra })

  const project = (extra: Values = {}) =>
    insert('projects', {
      id: uuidv7(),
      workspace_id: ids.workspace,
      created_by_id: ids.user,
      name: 'Сайт кофейни',
      updated_at: at,
      ...extra,
    })

  const attachment = (extra: Values = {}) => {
    const id = (extra.id as string | undefined) ?? randomUUID()
    return insert('attachments', {
      id,
      workspace_id: ids.workspace,
      uploaded_by_id: ids.user,
      source: 'web',
      s3_key: `inbox/${ids.workspace}/${id}`,
      file_name: 'photo.jpg',
      content_type: 'image/jpeg',
      size_bytes: 1024,
      expires_at: later,
      ...extra,
    })
  }

  /** Starting, so it holds the browser of its task: at most one of these per task. */
  const session = (extra: Values = {}) =>
    insert('browser_sessions', {
      id: randomUUID(),
      task_id: ids.chat,
      workspace_id: ids.workspace,
      created_at: at,
      last_activity_at: at,
      expires_at: later,
      ...extra,
    })

  const closed = { status: 'closed', closed_at: later, close_reason: 'task_done' }

  const ticket = (sessionId: unknown, extra: Values = {}) =>
    insert('browser_stream_tickets', {
      id: randomUUID(),
      session_id: sessionId,
      user_id: ids.user,
      token_hash: createHash('sha256').update(randomUUID()).digest('hex'),
      created_at: at,
      expires_at: later,
      ...extra,
    })

  const checkpoint = (sessionId: unknown, extra: Values = {}) =>
    insert('browser_checkpoints', {
      id: randomUUID(),
      task_id: ids.chat,
      session_id: sessionId,
      kind: 'post',
      object_id: '42',
      edit_url: 'https://example.invalid/wp-admin/post.php?post=42&action=edit',
      updated_at: at,
      ...extra,
    })

  beforeAll(async () => {
    await insert('users', {
      id: ids.user,
      name: 'Synthetic',
      email: `${ids.user}@example.invalid`,
      updated_at: at,
    })
    for (const id of [ids.workspace, ids.other])
      await insert('workspaces', { id, name: 'Synthetic', updated_at: at })
    await chat({ id: ids.chat, needs_browser: true })
  })

  // A writer that knows no surname still creates a user.
  it('keeps the surname of a user optional', async () => {
    const user = await insert('users', {
      id: randomUUID(),
      name: 'Мария',
      email: `${randomUUID()}@example.invalid`,
      updated_at: at,
    })
    expect(user).toMatchObject({ last_name: null })
    const { rows } = await query(
      'UPDATE users SET last_name = $2 WHERE id = $1 RETURNING last_name',
      [user.id, 'Иванова'],
    )
    expect(rows).toEqual([{ last_name: 'Иванова' }])
  })

  describe('tasks', () => {
    it('lets a chat need nothing or the browser, and fixes that when it is created', async () => {
      const plain = await chat()
      expect(plain.needs_browser).toBe(false)
      const browsing = await chat({ needs_browser: true })
      for (const { id } of [plain, browsing])
        await refuses(
          () => query('UPDATE tasks SET needs_browser = NOT needs_browser WHERE id = $1', [id]),
          'tasks_requirements_fixed',
        )
      // Everything else of a task changes, the requirement written again included.
      await query(
        `UPDATE tasks SET status = 'cancelled', title = 'x', needs_browser = needs_browser
          WHERE id = $1`,
        [browsing.id],
      )
    })

    // The browser invents the id of a chat, and the lease of the chat is its id
    // (docs/plan/61-chats-first.md, К14).
    it.each([1, 3, 4, 5, 6, 8])('refuses a chat with an id of version %i', async (version) => {
      await refuses(() => chat({ id: uuidOf(version) }), 'tasks_chat_id_check')
    })

    it('takes a chat with an id of version 7', async () => {
      await chat({ id: uuidOf(7) })
    })

    it('takes its files, sessions, tickets and checkpoints away with a chat', async () => {
      const { id } = await chat({ needs_browser: true })
      const file = await attachment({ status: 'bound', task_id: id, bound_at: at })
      const browser = await session({ task_id: id })
      expect(browser.last_wrote_at).toBeNull()
      await query('UPDATE browser_sessions SET last_wrote_at = $1 WHERE id = $2', [at, browser.id])
      await ticket(browser.id)
      await checkpoint(browser.id, { task_id: id })
      const left = async () =>
        (
          await query(
            `SELECT (SELECT count(*)::int FROM attachments WHERE id = $1) AS files,
                    (SELECT count(*)::int FROM browser_sessions WHERE id = $2) AS sessions,
                    (SELECT count(*)::int FROM browser_stream_tickets WHERE session_id = $2) AS tickets,
                    (SELECT count(*)::int FROM browser_checkpoints WHERE session_id = $2) AS checkpoints`,
            [file.id, browser.id],
          )
        ).rows
      expect(await left()).toEqual([{ files: 1, sessions: 1, tickets: 1, checkpoints: 1 }])
      await query('DELETE FROM tasks WHERE id = $1', [id])
      expect(await left()).toEqual([{ files: 0, sessions: 0, tickets: 0, checkpoints: 0 }])
    })

    it('orders the chats of a workspace by the index of the list', async () => {
      const { rows } = await query<{ indexdef: string }>(
        `SELECT indexdef FROM pg_indexes
          WHERE schemaname = current_schema() AND indexname = 'tasks_workspace_updated_idx'`,
      )
      expect(rows).toHaveLength(1)
      expect(rows[0]?.indexdef).toContain('(workspace_id, updated_at DESC, id DESC)')
    })
  })

  // The scope of a lease and of an assignment is the id of the chat (`leaseScopeOf`): the column
  // keeps the name `site_id`, is required and is a key to nothing; the task fences both.
  describe('site_leases and turn_assignments', () => {
    it('leases a chat by its own id: the scope is required and no key, the task is one', async () => {
      const { id } = await chat()
      const lease = (extra: Values = {}) =>
        insert('site_leases', { site_id: id, updated_at: at, ...extra })
      let turnNo = 0
      const assignment = (extra: Values = {}) =>
        insert('turn_assignments', {
          id: randomUUID(),
          task_id: id,
          site_id: id,
          session_id: 'chat',
          turn_no: ++turnNo,
          executor: 'local',
          plan: {},
          first_epoch: 1,
          lease_epoch: 1,
          deadline_at: later,
          updated_at: at,
          ...extra,
        })
      await lease()
      await assignment()
      // A scope that is a row of no table.
      await lease({ site_id: randomUUID() })
      await assignment({ site_id: randomUUID() })
      for (const row of [lease, assignment])
        await expect(row({ site_id: null })).rejects.toMatchObject({
          code: NOT_NULL_VIOLATION,
          column: 'site_id',
        })
      await refuses(
        () =>
          lease({
            site_id: randomUUID(),
            operation: 'turn',
            holder_task_id: randomUUID(),
            expires_at: later,
          }),
        'site_leases_holder_task_id_fkey',
        FOREIGN_KEY_VIOLATION,
      )
      await refuses(
        () => assignment({ task_id: randomUUID() }),
        'turn_assignments_task_id_fkey',
        FOREIGN_KEY_VIOLATION,
      )
    })
  })

  describe('attachments', () => {
    it('binds an attachment to a chat exactly while it is sent, under its own key', async () => {
      await attachment()
      await attachment({ status: 'ready' })
      await attachment({ status: 'deleted' })
      await attachment({ status: 'bound', task_id: ids.chat, bound_at: at })
      for (const shape of [
        { status: 'bound' },
        { status: 'bound', task_id: ids.chat },
        { status: 'bound', bound_at: at },
        { status: 'ready', task_id: ids.chat, bound_at: at },
        { status: 'deleted', task_id: ids.chat, bound_at: at },
        { status: 'uploading', bound_at: at },
      ])
        await refuses(() => attachment(shape), 'attachments_bound_check')
      const id = randomUUID()
      for (const key of [
        `inbox/${ids.workspace}/${randomUUID()}`,
        `inbox/${randomUUID()}/${id}`,
        'inbox/elsewhere',
      ])
        await refuses(() => attachment({ id, s3_key: key }), 'attachments_key_check')
    })
  })

  describe('browser_sessions', () => {
    it('keeps one session that holds a browser per chat', async () => {
      const { id } = await chat({ needs_browser: true })
      const other = await chat({ needs_browser: true })
      await session({ task_id: id, status: 'ready', ready_at: at })
      for (const shape of [{}, { status: 'ready', ready_at: at }])
        await refuses(
          () => session({ task_id: id, ...shape }),
          'browser_sessions_open_task_key',
          UNIQUE_VIOLATION,
        )
      // Closed ones are history: as many as there were, beside the open one.
      for (const status of ['closed', 'failed', 'lost'])
        await session({
          ...closed,
          task_id: id,
          status,
          ready_at: status === 'failed' ? null : at,
        })
      await session({ task_id: other.id })
    })

    it('closes a session with the moment and the reason, and only a closed one', async () => {
      for (const shape of [
        { status: 'closed', close_reason: null, closed_at: null },
        { status: 'closed', close_reason: null },
        { status: 'lost', closed_at: null },
        { status: 'starting' },
        { status: 'ready', ready_at: at },
      ])
        await refuses(() => session({ ...closed, ...shape }), 'browser_sessions_closed_check')
      await session({
        ...closed,
        status: 'failed',
        close_reason: 'crashed',
        error_code: 'LAUNCH_FAILED',
      })
    })

    it.each([
      ['browser_sessions_close_reason_check', { close_reason: 'Task done' }],
      ['browser_sessions_error_code_check', { error_code: 'bad code' }],
      ['browser_sessions_control_epoch_check', { control_epoch: -1 }],
      ['browser_sessions_viewport_version_check', { viewport_version: 0 }],
      ['browser_sessions_expiry_check', { expires_at: at }],
    ])('holds a closed session to %s', async (constraint, shape) => {
      await refuses(() => session({ ...closed, ...shape }), constraint)
    })

    it('has a session ready exactly when it says since when', async () => {
      const { id } = await chat({ needs_browser: true })
      for (const shape of [{ status: 'ready' }, { ready_at: at }])
        await refuses(() => session({ task_id: id, ...shape }), 'browser_sessions_ready_check')
    })

    it('asks for help with a reason of the domain and words of up to 500 characters', async () => {
      for (const reason of browserHelpReasons)
        await session({ ...closed, help_reason: reason, help_message: 'Войдите, пожалуйста' })
      for (const help of [
        { help_reason: 'login' },
        { help_message: 'Войдите' },
        { help_reason: 'payment', help_message: 'Оплатите' },
        { help_reason: 'login', help_message: '' },
      ])
        await refuses(() => session({ ...closed, ...help }), 'browser_sessions_help_check')
      await session({ ...closed, help_reason: 'login', help_message: 'я'.repeat(500) })
      await expect(
        session({ ...closed, help_reason: 'login', help_message: 'я'.repeat(501) }),
      ).rejects.toMatchObject({ code: STRING_TOO_LONG })
    })
  })

  describe('browser_stream_tickets', () => {
    it('keeps only the hash of a ticket, once', async () => {
      const { id } = await session(closed)
      const hash = 'a'.repeat(64)
      await ticket(id, { token_hash: hash })
      await refuses(
        () => ticket(id, { token_hash: hash }),
        'browser_stream_tickets_token_hash_key',
        UNIQUE_VIOLATION,
      )
      for (const tokenHash of ['A'.repeat(64), 'a'.repeat(63) + 'g'])
        await refuses(
          () => ticket(id, { token_hash: tokenHash }),
          'browser_stream_tickets_token_hash_check',
        )
      await refuses(() => ticket(id, { expires_at: at }), 'browser_stream_tickets_expiry_check')
      await refuses(
        () => ticket(id, { user_id: randomUUID() }),
        'browser_stream_tickets_user_id_fkey',
        FOREIGN_KEY_VIOLATION,
      )
    })
  })

  describe('browser_checkpoints', () => {
    it('keeps one checkpoint per object of a chat, and what a read found only while confirmed', async () => {
      const { id } = await session(closed)
      await checkpoint(id)
      await refuses(
        () => checkpoint(id),
        'browser_checkpoints_task_id_kind_object_id_key',
        UNIQUE_VIOLATION,
      )
      await checkpoint(id, { object_id: '43', state: 'verified', verified: '{"kind":"post"}' })
      for (const shape of [
        { state: 'verified' },
        { state: 'unverified', verified: '{"kind":"post"}' },
        { state: 'verified', verified: '[1]' },
      ])
        await refuses(
          () => checkpoint(id, { object_id: '44', ...shape }),
          'browser_checkpoints_verified_check',
        )
      for (const shape of [
        { object_id: '' },
        { object_id: '42/../1' },
        { kind: 'Post' },
        { kind: 'post-type' },
      ])
        await refuses(() => checkpoint(id, shape), 'browser_checkpoints_object_check')
    })
  })

  describe('projects', () => {
    it.each([
      ['an id of another version than 7', 'projects_id_check', { id: randomUUID() }],
      ['a blank name', 'projects_name_check', { name: '   ' }],
      ['a name of two lines', 'projects_name_check', { name: 'две\nстроки' }],
      ['a blank goal', 'projects_goal_check', { goal: ' ' }],
      [
        'instructions of 8001 characters',
        'projects_instructions_check',
        { instructions: 'я'.repeat(8001) },
      ],
      ['a trash without the day of its purge', 'projects_trash_check', { deleted_at: at }],
    ])('refuses a project with %s', async (_, constraint, values) => {
      await refuses(() => project(values), constraint)
    })

    it('takes instructions of 8000 characters and a trash with the day of its purge', async () => {
      await project({ instructions: 'я'.repeat(8000) })
      await project({ deleted_at: at, purge_after: later })
    })

    // The procedures check it, and the trigger is the line no bug of theirs crosses.
    it('puts a chat only into a live project of its own workspace', async () => {
      const { id } = await chat()
      const move = (projectId: unknown) => () =>
        query('UPDATE tasks SET project_id = $1 WHERE id = $2', [projectId, id])
      await move((await project()).id)()

      const foreign = await project({ workspace_id: ids.other })
      await refuses(move(foreign.id), 'tasks_project_workspace')
      await refuses(() => chat({ project_id: foreign.id }), 'tasks_project_workspace')

      const trashed = await project({ deleted_at: at, purge_after: later })
      await refuses(move(trashed.id), 'tasks_project_workspace')
    })

    it('keeps a chat in a project put into the trash, and frees it when the project is purged', async () => {
      const own = await project()
      const { id } = await chat({ project_id: own.id })
      await query('UPDATE projects SET deleted_at = now(), purge_after = now() WHERE id = $1', [
        own.id,
      ])
      // Other columns of the chat change freely: the trigger reads only a change of its project.
      await query(`UPDATE tasks SET title = 'Новое' WHERE id = $1`, [id])
      await query('DELETE FROM projects WHERE id = $1', [own.id])
      const { rows } = await query('SELECT project_id FROM tasks WHERE id = $1', [id])
      expect(rows).toEqual([{ project_id: null }])
    })
  })
})
