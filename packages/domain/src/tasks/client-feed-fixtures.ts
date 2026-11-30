import type { FeedEventType } from './client-feed.ts'

/**
 * Frozen samples of stored feed rows, one or more per type and version. Rows are immutable and
 * live as long as their task, so every sample must stay readable: samples are only added,
 * never edited or removed.
 */
export interface FeedFixture {
  name: string
  type: FeedEventType
  payload: Readonly<Record<string, unknown>>
}

const author = '018f3b2e-7c4a-7b1c-9d2e-3f4a5b6c7d8e'
const request = '018f3b2e-7c4a-7b1c-9d2e-3f4a5b6c7d8f'

export const feedFixtures: readonly FeedFixture[] = Object.freeze([
  {
    name: 'request v1 first',
    type: 'feed.request',
    payload: {
      v: 1,
      kind: 'first',
      text: 'Поменяйте телефон в шапке на +7 (495) 123-45-67.\nИ добавьте блок «Отзывы».',
      authorId: author,
      requestId: request,
    },
  },
  {
    name: 'request v1 answer',
    type: 'feed.request',
    payload: {
      v: 1,
      kind: 'answer',
      text: 'Да, на главной.',
      authorId: author,
      requestId: request,
      answersEventId: '4812',
    },
  },
  {
    name: 'request v1 retry',
    type: 'feed.request',
    payload: { v: 1, kind: 'retry', authorId: author, requestId: request },
  },
  {
    name: 'request v1 retry of a failure',
    type: 'feed.request',
    payload: { v: 1, kind: 'retry', authorId: author, requestId: request, failureEventId: '4815' },
  },
  {
    name: 'request v1 first with attachments',
    type: 'feed.request',
    payload: {
      v: 1,
      kind: 'first',
      text: 'Поставьте это фото на главную.',
      authorId: author,
      requestId: request,
      attachments: ['018f3b2e-7c4a-7b1c-9d2e-3f4a5b6c7d90', '018f3b2e-7c4a-7b1c-9d2e-3f4a5b6c7d91'],
    },
  },
  {
    name: 'step v1 work',
    type: 'feed.step',
    payload: { v: 1, turn: 1, attempt: 1, step: 'work' },
  },
  {
    name: 'step v1 save',
    type: 'feed.step',
    payload: { v: 1, turn: 1, attempt: 1, step: 'save' },
  },
  {
    name: 'question v1 agent',
    type: 'feed.question',
    payload: {
      v: 1,
      kind: 'agent',
      turn: 1,
      intro: 'Чтобы продолжить, мне нужно уточнить две вещи.',
      questions: [
        { text: 'На какой странице показать блок?', options: [] },
        { text: 'Какой заголовок у блока?', options: ['Отзывы', 'Нам доверяют'] },
      ],
    },
  },
  {
    name: 'question v1 ceiling',
    type: 'feed.question',
    payload: { v: 1, kind: 'ceiling', turn: 3, reason: 'step', spent: 12, held: 15, left: 3 },
  },
  {
    name: 'result v1 done',
    type: 'feed.result',
    payload: {
      v: 1,
      turn: 2,
      message: 'Телефон в шапке заменён. Проверьте, пожалуйста, как он выглядит.',
      site: 'changed',
      next: 'done',
      filesChanged: null,
      changeType: 'content',
      needsApproval: false,
      risk: 'low',
    },
  },
  {
    name: 'result v1 awaiting approval',
    type: 'feed.result',
    payload: {
      v: 1,
      turn: 2,
      message: 'На главной появится блок «Отзывы» с тремя карточками.',
      site: 'unchanged',
      next: 'awaiting_approval',
      filesChanged: 3,
      changeType: 'code',
      needsApproval: true,
      risk: 'medium',
    },
  },
  {
    name: 'failure v1 before a turn',
    type: 'feed.failure',
    payload: { v: 1, turn: null, code: 'unavailable', site: 'unchanged', credits: null },
  },
  {
    name: 'failure v1 with restored content',
    type: 'feed.failure',
    payload: { v: 1, turn: 4, code: 'timeout', site: 'restored', credits: 'returned' },
  },
  {
    name: 'failure v1 that kept the candidate',
    type: 'feed.failure',
    payload: {
      v: 1,
      turn: 3,
      code: 'technical',
      site: 'unchanged',
      credits: null,
      next: 'awaiting_approval',
    },
  },
  {
    name: 'cancelled v1 not available',
    type: 'feed.cancelled',
    payload: { v: 1, turn: 2, by: 'not_available', site: 'unchanged', credits: 'returned' },
  },
  {
    name: 'cancelled v1 queue timeout',
    type: 'feed.cancelled',
    payload: { v: 1, turn: null, by: 'queue_timeout', site: 'unchanged', credits: 'expired' },
  },
  {
    name: 'cancelled v1 by a person',
    type: 'feed.cancelled',
    payload: {
      v: 1,
      turn: 1,
      by: 'customer',
      authorId: author,
      site: 'check',
      credits: null,
    },
  },
  // docs/plan/53-chat-preview-release.md: a dialog with a candidate and its release.
  {
    name: 'request v1 revision',
    type: 'feed.request',
    payload: {
      v: 1,
      kind: 'revision',
      text: 'Сделайте заголовок блока крупнее.',
      authorId: author,
      requestId: request,
      candidateRevision: 1,
    },
  },
  {
    name: 'request v1 command',
    type: 'feed.request',
    payload: { v: 1, kind: 'command', command: 'release', authorId: author, requestId: request },
  },
  {
    name: 'candidate v1',
    type: 'feed.candidate',
    payload: {
      v: 1,
      turn: 1,
      revision: 1,
      version: 'v1.3.0',
      bump: 'minor',
      files: { added: 2, modified: 1, deleted: 0 },
      media: 1,
      records: 3,
    },
  },
  {
    name: 'decision v1 release',
    type: 'feed.decision',
    payload: { v: 1, kind: 'release', authorId: author, revision: 1, version: 'v1.3.0' },
  },
  {
    name: 'release v1 installed',
    type: 'feed.release',
    payload: {
      v: 1,
      releaseId: '018f3b2e-7c4a-7b1c-9d2e-3f4a5b6c7d92',
      version: 'v1.3.0',
      outcome: 'installed',
      reason: null,
      credits: null,
    },
  },
  {
    name: 'release v1 rolled back',
    type: 'feed.release',
    payload: {
      v: 1,
      releaseId: '018f3b2e-7c4a-7b1c-9d2e-3f4a5b6c7d93',
      version: 'v1.3.1',
      outcome: 'rolled_back',
      reason: 'site_check',
      credits: 'returned',
    },
  },
  {
    name: 'update v1 conflict',
    type: 'feed.update',
    payload: { v: 1, outcome: 'conflict', conflicts: 2 },
  },
  {
    name: 'rewind v1',
    type: 'feed.rewind',
    payload: { v: 1, turn: 2, files: false, site: 'check' },
  },
  {
    name: 'redo v1',
    type: 'feed.redo',
    payload: { v: 1, turn: 2, files: false, open: false },
  },
  {
    name: 'edit v1 saved',
    type: 'feed.edit',
    payload: {
      v: 1,
      editId: '0199a3f2-0000-7000-8000-0000000000e1',
      path: 'wp-content/themes/kadence/style.css',
      outcome: 'saved',
      revision: 2,
    },
  },
  {
    name: 'undo v1 confirmed',
    type: 'feed.undo',
    payload: {
      v: 1,
      stage: 'confirmed',
      undoId: '018f3b2e-7c4a-7b1c-9d2e-3f4a5b6c7d94',
      releaseId: '018f3b2e-7c4a-7b1c-9d2e-3f4a5b6c7d92',
      undoneVersion: 'v1.3.0',
      version: 'v1.3.2',
      authorId: author,
    },
  },
  {
    name: 'undo v1 installed',
    type: 'feed.undo',
    payload: {
      v: 1,
      stage: 'installed',
      undoId: '018f3b2e-7c4a-7b1c-9d2e-3f4a5b6c7d94',
      releaseId: '018f3b2e-7c4a-7b1c-9d2e-3f4a5b6c7d92',
      undoneVersion: 'v1.3.0',
      version: 'v1.3.2',
      returnsTo: 'v1.2.0',
      reason: null,
      records: { returned: 2, kept: 1 },
    },
  },
  // docs/plan/57-browser-tasks.md: a task done in the browser of the task.
  {
    name: 'screenshot v1',
    type: 'feed.screenshot',
    payload: {
      v: 1,
      screenshotId: '018f3b2e-7c4a-7b1c-9d2e-3f4a5b6c7d95',
      number: 1,
      width: 1280,
      height: 800,
    },
  },
  // docs/plan/66-chat-visuals.md, В8: a file the agent made for the client.
  {
    name: 'file v1',
    type: 'feed.file',
    payload: {
      v: 1,
      fileId: '018f3b2e-7c4a-8b1c-9d2e-3f4a5b6c7da1',
      name: 'Смета.xlsx',
      sizeBytes: 18_432,
    },
  },
  // docs/plan/66-chat-visuals.md, В8: not all the files of the agent came.
  {
    name: 'file_left v1 skipped',
    type: 'feed.file_left',
    payload: { v: 1, reason: 'skipped', count: 2 },
  },
  {
    name: 'file_left v1 refused',
    type: 'feed.file_left',
    payload: { v: 1, reason: 'refused', count: 0 },
  },
  // docs/plan/69-pages.md, Ст23: a page got its version, or did not.
  {
    name: 'page v1',
    type: 'feed.page',
    payload: {
      v: 1,
      pageId: '018f3b2e-7c4a-7b1c-9d2e-3f4a5b6c7db1',
      slug: 'aaaaaaaaaaaaaaaaaaaaaaaaaa',
      title: 'Прайс на ноябрь',
      version: 2,
      kind: 'html',
    },
  },
  {
    name: 'page_left v1 missing',
    type: 'feed.page_left',
    payload: { v: 1, pageId: '018f3b2e-7c4a-7b1c-9d2e-3f4a5b6c7db1', reason: 'missing' },
  },
  // docs/plan/73-pages-sites.md, Дер27: a page the agent moved to the trash with its branch.
  {
    name: 'page_change v1 trashed',
    type: 'feed.page_change',
    payload: {
      v: 1,
      pageId: '018f3b2e-7c4a-7b1c-9d2e-3f4a5b6c7db1',
      title: 'Цены',
      change: 'trashed',
      pages: 4,
    },
  },
  // docs/plan/69-pages.md, Ст19, Ст22: a document, a change of it, sections sent back.
  {
    name: 'doc v1',
    type: 'feed.doc',
    payload: { v: 1, docId: '018f3b2e-7c4a-7b1c-9d2e-3f4a5b6c7dc1' },
  },
  {
    name: 'doc_touch v1',
    type: 'feed.doc_touch',
    payload: { v: 1, docId: '018f3b2e-7c4a-7b1c-9d2e-3f4a5b6c7dc1', revision: 4 },
  },
  // docs/plan/88-artifacts.md, Ар46, Ар19: an artifact of the turn, writes sent back.
  {
    name: 'artifact v1',
    type: 'feed.artifact',
    payload: {
      v: 1,
      artifactId: '018f3b2e-7c4a-7b1c-9d2e-3f4a5b6c7dc1',
      kind: 'document',
      created: true,
    },
  },
  {
    name: 'facts v1',
    type: 'feed.facts',
    payload: {
      v: 1,
      layout: { unit: 'slide', changed: 22, checked: 20, flagged: 1 },
      sources: { unopened: 2, snippet: 0 },
    },
  },
  {
    name: 'artifact_left v1',
    type: 'feed.artifact_left',
    payload: {
      v: 1,
      artifactId: '018f3b2e-7c4a-7b1c-9d2e-3f4a5b6c7dc1',
      blocks: 2,
      reason: 'refused',
    },
  },
  {
    name: 'doc_left v1',
    type: 'feed.doc_left',
    payload: {
      v: 1,
      docId: '018f3b2e-7c4a-7b1c-9d2e-3f4a5b6c7dc1',
      sections: 1,
      reason: 'refused',
    },
  },
  // docs/plan/84-projects.md, ПР18: a note the agent saved, and one it did not keep.
  {
    name: 'memory_change v1 saved',
    type: 'feed.memory_change',
    payload: {
      v: 1,
      action: 'saved',
      entryId: '018f3b2e-7c4a-7b1c-9d2e-3f4a5b6c7dd1',
      kind: 'fact',
      text: 'Цены на сайте — только из прайса',
    },
  },
  {
    name: 'memory_left v1 secret',
    type: 'feed.memory_left',
    payload: { v: 1, action: 'save', reason: 'secret' },
  },
  // docs/plan/109-appearance.md, §C.4: a change of the cabinet's look applied, and one proposed.
  {
    name: 'appearance_change v1 applied',
    type: 'feed.appearance_change',
    payload: {
      v: 1,
      changeId: '018f3b2e-7c4a-7b1c-9d2e-3f4a5b6c7de1',
      outcome: 'applied',
      areas: ['scheme', 'colors', 'background'],
      preset: null,
      scheme: 'dark',
      background: { kind: 'motion', preset: 'aurora' },
      swatches: {
        light: ['#fff8ec', '#fffcf5', '#2fd4a3', '#241710'],
        dark: ['#241710', '#352217', '#2fd4a3', '#fff1de'],
      },
      adjusted: 1,
    },
  },
  {
    name: 'appearance_change v1 proposed',
    type: 'feed.appearance_change',
    payload: {
      v: 1,
      changeId: '018f3b2e-7c4a-7b1c-9d2e-3f4a5b6c7de2',
      outcome: 'proposed',
      reason: 'not_asked',
      areas: ['preset'],
      preset: 'sea',
      scheme: null,
      background: { kind: 'gradient' },
      swatches: null,
      adjusted: 0,
    },
  },
  // docs/plan/84-projects.md, ПР12, ПР26: what a turn left in the chat's branch, and changes not kept.
  {
    name: 'repo_changes v1',
    type: 'feed.repo_changes',
    payload: {
      v: 1,
      branch: 'raditi/chat-0193a1b2c3d4',
      baseSha: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      headSha: 'cccccccccccccccccccccccccccccccccccccccc',
      diffSha256: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
      files: 1,
      additions: 3,
      deletions: 0,
      list: [{ path: 'README.md', additions: 3, deletions: 0 }],
      ciTouched: false,
      pushed: false,
      mergeRequest: null,
    },
  },
  {
    name: 'repo_left v1 secret',
    type: 'feed.repo_left',
    payload: { v: 1, reason: 'secret_found', paths: ['config.js'] },
  },
  // ПР13, ПР14: the agent's proposal of a merge request, and what a button did.
  {
    name: 'repo_proposal v1',
    type: 'feed.repo_proposal',
    payload: {
      v: 1,
      reservedId: '0193a1b2-c3d4-7e5f-8a6b-7c8d9e0f1a2b',
      title: 'Зимнее меню',
      description: 'Цены по прайсу и блок «Зимние пироги».',
      draft: false,
    },
  },
  {
    name: 'repo_action v1 open_mr',
    type: 'feed.repo_action',
    payload: {
      v: 1,
      actionId: '0193a1b2-c3d4-7e5f-8a6b-7c8d9e0f1a2c',
      kind: 'open_mr',
      state: 'done',
      number: 37,
      url: 'https://gitlab.example.ru/kolos/site/-/merge_requests/37',
    },
  },
  {
    name: 'request v1 resume',
    type: 'feed.request',
    payload: { v: 1, kind: 'resume', authorId: author, requestId: request },
  },
  {
    name: 'question v1 browser login',
    type: 'feed.question',
    payload: {
      v: 1,
      kind: 'browser',
      turn: 1,
      reason: 'login',
      message: 'Войдите, пожалуйста, в админку сайта — дальше я продолжу сам.',
    },
  },
  {
    name: 'question v1 browser unconfirmed',
    type: 'feed.question',
    payload: { v: 1, kind: 'browser', turn: 2, reason: 'unconfirmed' },
  },
  {
    name: 'result v1 with objects',
    type: 'feed.result',
    payload: {
      v: 1,
      turn: 2,
      message: 'Новость добавлена и опубликована.',
      site: 'changed',
      next: 'done',
      filesChanged: null,
      changeType: 'content',
      needsApproval: false,
      risk: 'low',
      objects: [
        {
          kind: 'post',
          title: 'Выставка 12 ноября',
          status: 'published',
          url: 'https://example.ru/2026/10/vystavka/',
          editUrl: 'https://example.ru/wp-admin/post.php?post=42&action=edit',
        },
      ],
    },
  },
  {
    name: 'cancelled v1 with objects',
    type: 'feed.cancelled',
    payload: {
      v: 1,
      turn: 1,
      by: 'customer',
      authorId: author,
      site: 'check',
      credits: 'returned',
      objects: [
        {
          kind: 'post',
          title: null,
          status: 'draft',
          editUrl: 'https://example.ru/wp-admin/post.php?post=43&action=edit',
        },
      ],
    },
  },
  // docs/plan/82-scheduled-tasks.md, Зп33, Зп35: a scheduled task the agent created, and a change
  // of one it could not make.
  {
    name: 'schedule_change v1 created',
    type: 'feed.schedule_change',
    payload: {
      v: 1,
      action: 'created',
      scheduleId: '018f3b2e-7c4a-7b1c-9d2e-3f4a5b6c7de1',
      name: 'Курс валют',
      instructions:
        'Пришли курс доллара, евро и юаня по ЦБ на сегодня и насколько он изменился со вчера.',
      triggers: [{ kind: 'weekdays', time: '09:00' }],
      timezone: 'Europe/Moscow',
      nextRunAt: '2026-11-16T06:00:00.000Z',
      effort: 'low',
      notify: true,
    },
  },
  {
    name: 'schedule_left v1 limit',
    type: 'feed.schedule_left',
    payload: { v: 1, action: 'create', name: 'Идеи для постов', reason: 'limit' },
  },
  {
    name: 'failure v1 with objects',
    type: 'feed.failure',
    payload: {
      v: 1,
      turn: 3,
      code: 'timeout',
      site: 'check',
      credits: 'returned',
      objects: [{ kind: 'page', title: 'Контакты', status: 'missing' }],
    },
  },
  {
    name: 'vk_proposal v1 post',
    type: 'feed.vk_proposal',
    payload: {
      v: 1,
      kind: 'post',
      reservedId: '018f3b2e-7c4a-7b1c-9d2e-3f4a5b6c7e01',
      communityId: '018f3b2e-7c4a-7b1c-9d2e-3f4a5b6c7e02',
      community: 'Кофейня у дома',
      text: 'Мы открылись! Ждём вас с 9:00.',
      publishAt: null,
    },
  },
  {
    name: 'vk_action v1 done',
    type: 'feed.vk_action',
    payload: {
      v: 1,
      actionId: '018f3b2e-7c4a-7b1c-9d2e-3f4a5b6c7e03',
      reservedId: '018f3b2e-7c4a-7b1c-9d2e-3f4a5b6c7e01',
      kind: 'post',
      state: 'done',
      url: 'https://vk.com/wall-1001_11',
    },
  },
  {
    name: 'mail_sent v1',
    type: 'feed.mail_sent',
    payload: {
      v: 1,
      reservedId: '018f3b2e-7c4a-7b1c-9d2e-3f4a5b6c7e04',
      subject: 'Отчёт о продажах за неделю',
      preview: 'Здравствуйте! Выручка за неделю выросла на 12 %…',
    },
  },
  {
    name: 'mail_left v1 secret',
    type: 'feed.mail_left',
    payload: { v: 1, reason: 'secret' },
  },
])
