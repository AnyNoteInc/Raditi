// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { plain } from '@/components/billing/testing'

import type { DialogListItem, DialogListPage } from './chat-types'
import { listRepoHint } from './chat-texts'
import { ArchiveButton, DialogList, ProjectChats, withFirstPage } from './dialog-list'
import { SearchDialog } from './search-dialog'
import { declared } from './testing'

const {
  listPage,
  segment,
  address,
  rename,
  remove,
  pin,
  archive,
  search,
  moveToProject,
  projects,
  folders,
  head,
} = vi.hoisted(() => ({
  listPage: vi.fn<(input: { cursor?: string }) => Promise<DialogListPage>>(),
  segment: { current: null as string | null },
  /** The query of the address: `?project=` of a new chat. */
  address: { search: '' },
  rename: vi.fn<(input: { taskId: string; title: string }) => Promise<{ title: string }>>(),
  remove: vi.fn<(input: { taskId: string }) => Promise<{ removed: true }>>(),
  pin: vi.fn<(input: { taskId: string; pinned: boolean }) => Promise<{ pinned: boolean }>>(),
  archive:
    vi.fn<(input: { taskId: string; archived: boolean }) => Promise<{ archived: boolean }>>(),
  search: vi.fn<(input: { query: string }) => Promise<{ items: DialogListItem[] }>>(),
  moveToProject:
    vi.fn<
      (input: { taskId: string; projectId: string | null }) => Promise<{ projectId: string | null }>
    >(),
  projects: vi.fn(async () => ({ items: [] as unknown[] })),
  folders: vi.fn<
    () => Promise<{
      folders: Array<{
        project: { id: string; name: string } | null
        archived: boolean
        count: number
        attention: boolean
      }>
    }>
  >(),
  head: vi.fn<(input: { taskId: string }) => Promise<{ project: { id: string } | null }>>(),
}))

const mutation = <I, O>(fn: (input: I) => Promise<O>) => ({
  mutationOptions: () => ({ mutationFn: fn }),
})

vi.mock('next/navigation', () => ({
  useSelectedLayoutSegment: () => segment.current,
  useSearchParams: () => new URLSearchParams(address.search),
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  usePathname: () => '/projects',
}))
vi.mock('@/trpc/client', () => ({
  useTRPCClient: () => ({
    task: {
      list: { query: listPage },
      search: { query: search },
      folders: { query: folders },
      get: { query: head },
    },
  }),
  useTRPC: () => ({
    task: {
      rename: mutation(rename),
      remove: mutation(remove),
      pin: mutation(pin),
      archive: mutation(archive),
      moveToProject: mutation(moveToProject),
    },
    project: {
      pathKey: () => ['project'],
      list: { queryOptions: () => ({ queryKey: ['project.list'], queryFn: projects }) },
    },
    billing: { usage: { queryKey: () => ['billing.usage'] } },
    artifact: { list: { pathKey: () => ['artifact.list'] } },
  }),
}))

const now = new Date()
const yesterday = new Date(now.getTime() - 36 * 60 * 60_000)

function dialog(id: string, patch: Partial<DialogListItem> = {}): DialogListItem {
  return {
    id: `0199a3f2-0000-7000-8000-${id.padStart(12, '0')}`,
    title: 'Поменять цену капучино',
    status: 'done',
    answered: false,
    rewound: false,
    failed: false,
    createdAt: now,
    updatedAt: now,
    pinned: false,
    archived: false,
    telegram: false,
    project: null,
    schedule: null,
    repo: null,
    ...patch,
  }
}

function showList({ grouped = false }: { grouped?: boolean } = {}) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const list = () => (
    <QueryClientProvider client={queryClient}>
      <DialogList grouped={grouped} />
      {/* The frame pins «Архив» at the bottom of the column (docs/plan/77, Р1). */}
      <ArchiveButton />
    </QueryClientProvider>
  )
  const { rerender } = render(list())
  /** The column stays mounted: the page beside it moved. */
  return (next: string | null) => {
    segment.current = next
    rerender(list())
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  segment.current = null
  address.search = ''
})

describe('the list of dialogs', () => {
  it('puts the dialogs that wait for the client first, each with its status in words', async () => {
    listPage.mockResolvedValue({
      pinned: [],
      items: [
        dialog('1', { title: 'Новый баннер', status: 'running' }),
        dialog('2', { title: 'Цена латте', status: 'awaiting_approval' }),
        dialog('3', { title: 'Телефон в шапке', status: 'done', createdAt: yesterday }),
      ],
      nextCursor: null,
    })
    showList()
    const waiting = await screen.findByRole('list', { name: 'Ждёт вашего решения' })
    expect(plain(waiting.textContent)).toContain('Цена латте')
    expect(plain(waiting.textContent)).toContain('Посмотрите и примените')
    expect(plain(screen.getByRole('list', { name: 'Сегодня' }).textContent)).toContain(
      'Новый баннер',
    )
    expect(plain(screen.getByRole('list', { name: 'Ранее' }).textContent)).toContain(
      'Телефон в шапке',
    )
    const link = within(waiting).getByRole('link')
    expect(link.getAttribute('href')).toBe(`/chats/${dialog('2').id}`)
    expect(listPage).toHaveBeenCalledWith({})
  })

  // Like a chat of Claude Code (owner's answer of 26.10.2026): the agent answered and asks
  // nothing — the dialog is not among those that wait, and says so.
  it('says «Агент ответил» of a dialog that waits for nothing, with no hint and not as waiting', async () => {
    listPage.mockResolvedValue({
      pinned: [],
      items: [dialog('4', { title: 'Про сайт', status: 'awaiting_user', answered: true })],
      nextCursor: null,
    })
    showList()
    const today = await screen.findByRole('list', { name: 'Сегодня' })
    expect(plain(today.textContent)).toContain('Агент ответил')
    expect(plain(today.textContent)).not.toContain('Ответьте агенту')
    expect(screen.queryByRole('list', { name: 'Ждёт вашего решения' })).toBeNull()
  })

  it('says that the request is undone of a chat `/undo` left waiting for nothing', async () => {
    listPage.mockResolvedValue({
      pinned: [],
      items: [
        dialog('4', { title: 'Про сайт', status: 'awaiting_user', answered: true, rewound: true }),
      ],
      nextCursor: null,
    })
    showList()
    const today = await screen.findByRole('list', { name: 'Сегодня' })
    expect(plain(today.textContent)).toContain('Запрос отменён')
    expect(plain(today.textContent)).not.toContain('Агент ответил')
    expect(screen.queryByRole('list', { name: 'Ждёт вашего решения' })).toBeNull()
  })

  // The owner, 06.11.2026: «просто помечай, что упало с ошибкой» — nothing to confirm or answer.
  it('says «Ошибка» of a chat whose last pass failed, with no hint and not as waiting', async () => {
    listPage.mockResolvedValue({
      pinned: [],
      items: [dialog('4', { title: 'Про сайт', status: 'awaiting_user', failed: true })],
      nextCursor: null,
    })
    showList()
    const today = await screen.findByRole('list', { name: 'Сегодня' })
    expect(plain(today.textContent)).toContain('Ошибка')
    expect(plain(today.textContent)).not.toContain('Нужен ваш ответ')
    expect(plain(today.textContent)).not.toContain('Ответьте агенту')
    expect(screen.queryByRole('list', { name: 'Ждёт вашего решения' })).toBeNull()
  })

  // docs/plan/82-scheduled-tasks.md, Зп43: a run of a scheduled task has its stopwatch.
  it('marks a chat of a run of a scheduled task with a stopwatch, and no other chat', async () => {
    listPage.mockResolvedValue({
      pinned: [],
      items: [
        dialog('5', {
          title: 'Сводка курсов',
          status: 'awaiting_user',
          answered: true,
          schedule: { id: null, name: 'Сводка курсов', trigger: 'schedule' },
        }),
        dialog('6', { title: 'Про сайт' }),
      ],
      nextCursor: null,
    })
    showList()
    const today = await screen.findByRole('list', { name: 'Сегодня' })
    const [run, other] = within(today).getAllByRole('link')
    expect(plain(run!.textContent)).toContain('Запуск запланированной задачи по расписанию')
    expect(run!.querySelector('[data-schedule-sign] svg')).not.toBeNull()
    expect(other!.querySelector('[data-schedule-sign]')).toBeNull()
  })

  it('renames a dialog in place from the menu of its row, and deletes one after asking', async () => {
    listPage.mockResolvedValue({
      pinned: [],
      items: [dialog('1'), dialog('2', { title: 'Цена латте' })],
      nextCursor: null,
    })
    rename.mockResolvedValueOnce({ title: 'Цена капучино' })
    remove.mockResolvedValueOnce({ removed: true })
    showList()
    fireEvent.click(
      await screen.findByRole('button', { name: 'Действия с чатом: Поменять цену капучино' }),
    )
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Переименовать' }))
    const name = screen.getByRole('textbox', { name: 'Название чата' })
    expect((name as HTMLInputElement).value).toBe('Поменять цену капучино')
    fireEvent.change(name, { target: { value: 'Цена капучино' } })
    fireEvent.keyDown(name, { key: 'Enter' })
    await waitFor(() => expect(rename).toHaveBeenCalledTimes(1))
    expect(rename.mock.calls[0]![0]).toEqual({ taskId: dialog('1').id, title: 'Цена капучино' })

    fireEvent.click(screen.getByRole('button', { name: 'Действия с чатом: Цена латте' }))
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Удалить' }))
    const ask = await screen.findByRole('dialog', { name: 'Удалить чат?' })
    // The artifacts of the chat go with it unless the client takes the box off.
    const box = within(ask).getByRole('checkbox', { name: /Удалить и артефакты этого чата/u })
    expect((box as HTMLInputElement).checked).toBe(true)
    fireEvent.click(box)
    expect((box as HTMLInputElement).checked).toBe(false)
    fireEvent.click(box)
    fireEvent.click(within(ask).getByRole('button', { name: 'Удалить' }))
    await waitFor(() => expect(remove).toHaveBeenCalledTimes(1))
    expect(remove.mock.calls[0]![0]).toEqual({ taskId: dialog('2').id, withArtifacts: true })
  })

  // MUI lets a menu item shrink to its content from `sm` up by a media query of its own, which wins
  // over a plain height: the pressing area of a finger (DESIGN.md) has to hold on every width.
  it('keeps the items of the menu of a row 44px high on every width', async () => {
    listPage.mockResolvedValue({ pinned: [], items: [dialog('1')], nextCursor: null })
    showList()
    fireEvent.click(
      await screen.findByRole('button', { name: 'Действия с чатом: Поменять цену капучино' }),
    )
    const items = [
      await screen.findByRole('menuitem', { name: 'Переименовать' }),
      screen.getByRole('menuitem', { name: 'Удалить' }),
    ]
    for (const item of items)
      for (const width of [390, 600, 900, 1200, 1440])
        expect(declared(item, 'min-height', width)).toBe('44px')
  })

  it('keeps the old name on Escape', async () => {
    listPage.mockResolvedValue({ pinned: [], items: [dialog('1')], nextCursor: null })
    showList()
    fireEvent.click(
      await screen.findByRole('button', { name: 'Действия с чатом: Поменять цену капучино' }),
    )
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Переименовать' }))
    const name = screen.getByRole('textbox', { name: 'Название чата' })
    fireEvent.change(name, { target: { value: 'Другое' } })
    fireEvent.keyDown(name, { key: 'Escape' })
    expect(screen.queryByRole('textbox', { name: 'Название чата' })).toBeNull()
    expect(rename).not.toHaveBeenCalled()
  })

  it('marks the open dialog as the current page', async () => {
    listPage.mockResolvedValue({ pinned: [], items: [dialog('1'), dialog('2')], nextCursor: null })
    segment.current = dialog('2').id.toUpperCase()
    showList()
    const links = await screen.findAllByRole('link')
    expect(links.map((link) => link.getAttribute('aria-current'))).toEqual([null, 'page'])
  })

  it('reads the next page on request', async () => {
    listPage
      .mockResolvedValueOnce({ pinned: [], items: [dialog('1')], nextCursor: 'c1' })
      .mockResolvedValueOnce({
        pinned: [],
        items: [dialog('2', { title: 'Второй' })],
        nextCursor: null,
      })
    showList()
    fireEvent.click(await screen.findByRole('button', { name: 'Показать ещё' }))
    expect(await screen.findByText('Второй')).toBeTruthy()
    expect(listPage).toHaveBeenLastCalledWith({ cursor: 'c1' })
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Показать ещё' })).toBeNull())
  })

  it('names a dialog without a title and says when there are none', async () => {
    listPage.mockResolvedValueOnce({
      pinned: [],
      items: [dialog('1', { title: null })],
      nextCursor: null,
    })
    showList()
    expect(await screen.findByText('Чат без названия')).toBeTruthy()
  })

  it('says there are no dialogs yet', async () => {
    listPage.mockResolvedValue({ pinned: [], items: [], nextCursor: null })
    showList()
    expect(
      await screen.findByText('Чатов пока нет. Напишите, что нужно сделать — чат появится здесь.'),
    ).toBeTruthy()
  })

  it('offers to read the list again when it failed', async () => {
    listPage.mockRejectedValueOnce(new Error('offline'))
    listPage.mockResolvedValue({ pinned: [], items: [dialog('1')], nextCursor: null })
    showList()
    expect(await screen.findByText('Не удалось загрузить чаты.')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Повторить' }))
    expect(await screen.findByText('Поменять цену капучино')).toBeTruthy()
  })
})

describe('pinned, archived and found chats (docs/plan/75, ВВ21)', () => {
  it('stand the pinned at the head of the list, under their own heading', async () => {
    listPage.mockResolvedValue({
      pinned: [dialog('9', { title: 'Закреплённый чат', pinned: true })],
      items: [dialog('1')],
      nextCursor: null,
    })
    showList()
    const heading = await screen.findByText('Закреплённые')
    const group = heading.parentElement as HTMLElement
    expect(within(group).getByText('Закреплённый чат')).toBeTruthy()
  })

  it('pin a chat from its menu', async () => {
    listPage.mockResolvedValue({ pinned: [], items: [dialog('1')], nextCursor: null })
    pin.mockResolvedValue({ pinned: true })
    showList()
    fireEvent.click(await screen.findByRole('button', { name: /Действия с чатом/ }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Закрепить' }))
    await waitFor(() =>
      expect(pin).toHaveBeenCalledWith(
        expect.objectContaining({ taskId: dialog('1').id, pinned: true }),
        expect.anything(),
      ),
    )
  })

  describe('chats in projects (docs/plan/84-projects.md, ПР2, ПР6)', () => {
    const KOLOS = { id: '0199a3f2-0000-7000-8000-00000000c001', name: 'Колос' }
    const TEA = { id: '0199a3f2-0000-7000-8000-00000000c002', name: 'Магазин чая' }
    const listed = (project: { id: string; name: string }) => ({
      ...project,
      goal: null,
      starred: false,
      archived: false,
      chats: 1,
      hasInstructions: false,
      activityAt: now,
      createdAt: now,
      purgeAfter: null,
    })

    it('names the project of a chat before its status', async () => {
      listPage.mockResolvedValue({
        pinned: [],
        items: [dialog('1', { project: KOLOS }), dialog('2', { title: 'Без проекта' })],
        nextCursor: null,
      })
      showList()
      const label = await screen.findByText('Колос')
      expect(label.closest('a')?.textContent).toContain('Поменять цену капучино')
      expect(screen.getAllByText('Колос')).toHaveLength(1)
    })

    it('moves a chat into another project from its menu, and out of it', async () => {
      listPage.mockResolvedValue({
        pinned: [],
        items: [dialog('1', { project: KOLOS })],
        nextCursor: null,
      })
      projects.mockResolvedValue({ items: [listed(KOLOS), listed(TEA)] })
      moveToProject.mockImplementation(async (input) => ({ projectId: input.projectId }))
      showList()
      fireEvent.click(await screen.findByRole('button', { name: /Действия с чатом/ }))
      fireEvent.click(screen.getByRole('menuitem', { name: 'Перенести в проект…' }))
      const window_ = await screen.findByRole('dialog', { name: 'Перенести в проект' })
      // The one it is in cannot be chosen.
      expect(
        (await within(window_).findByRole('button', { name: /Колос/ })).hasAttribute('disabled'),
      ).toBe(true)
      fireEvent.click(within(window_).getByRole('button', { name: /Магазин чая/ }))
      await waitFor(() =>
        expect(moveToProject).toHaveBeenCalledWith(
          expect.objectContaining({ taskId: dialog('1').id, projectId: TEA.id }),
          expect.anything(),
        ),
      )
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())

      fireEvent.click(screen.getByRole('button', { name: /Действия с чатом/ }))
      fireEvent.click(screen.getByRole('menuitem', { name: 'Убрать из проекта' }))
      await waitFor(() =>
        expect(moveToProject).toHaveBeenLastCalledWith(
          expect.objectContaining({ taskId: dialog('1').id, projectId: null }),
          expect.anything(),
        ),
      )
    })

    it('says why the server would not take a chat out while the agent works', async () => {
      listPage.mockResolvedValue({
        pinned: [],
        items: [dialog('1', { project: KOLOS, status: 'running' })],
        nextCursor: null,
      })
      moveToProject.mockRejectedValue(
        Object.assign(new Error('Агент сейчас работает в этом чате'), {
          data: { code: 'CONFLICT', domainCode: 'TASK_PROJECT_BUSY' },
        }),
      )
      showList()
      fireEvent.click(await screen.findByRole('button', { name: /Действия с чатом/ }))
      fireEvent.click(screen.getByRole('menuitem', { name: 'Убрать из проекта' }))
      expect((await screen.findByRole('alert')).textContent).toBe(
        'Агент сейчас работает в этом чате.',
      )
    })

    // The branch of a chat of a project in its row (docs/plan/84-projects.md, §4.8, ревью P9).
    describe('the hint of the branch of a chat', () => {
      const branch = (patch: Partial<NonNullable<DialogListItem['repo']>> = {}) => ({
        state: 'pushed' as const,
        sent: true,
        request: null,
        ...patch,
      })

      it('says first what waits for the client, then the merge request, then the branch', () => {
        expect(listRepoHint(null)).toBeNull()
        expect(listRepoHint(branch({ sent: false, request: { state: 'open' } }))).toBe(
          'изменения не отправлены',
        )
        expect(listRepoHint(branch({ request: { state: 'open' } }))).toBe(
          'запрос на слияние открыт',
        )
        expect(listRepoHint(branch({ request: { state: 'draft' } }))).toBe(
          'черновик запроса на слияние',
        )
        expect(listRepoHint(branch({ request: { state: 'merged' } }))).toBe(
          'принято в основную ветку',
        )
        expect(listRepoHint(branch({ state: 'merged' }))).toBe('принято в основную ветку')
        expect(listRepoHint(branch({ request: { state: 'closed' } }))).toBe(
          'запрос на слияние закрыт',
        )
        expect(listRepoHint(branch())).toBe('отправлено в ветку')
        // Every change was taken back before anything was sent: nothing to say.
        expect(listRepoHint(branch({ state: 'local' }))).toBeNull()
      })

      it('shows it in the rows of the chats panel, and only for a chat with a branch', async () => {
        listPage.mockResolvedValue({
          pinned: [],
          items: [
            dialog('1', {
              project: KOLOS,
              repo: branch({ state: 'local', sent: false }),
            }),
            dialog('2', {
              title: 'Новое меню',
              project: KOLOS,
              repo: branch({ request: { state: 'open' } }),
            }),
            dialog('3', { title: 'Вопрос', project: KOLOS }),
          ],
          nextCursor: null,
        })
        showList()
        const unsent = await screen.findByText('изменения не отправлены')
        expect(unsent.closest('a')?.textContent).toContain('Поменять цену капучино')
        expect(screen.getByText('запрос на слияние открыт').closest('a')?.textContent).toContain(
          'Новое меню',
        )
        expect(screen.getByText('Вопрос').closest('a')?.querySelector('[data-dialog-repo]')).toBe(
          null,
        )
      })

      it('shows it in «Чаты проекта», read for that project alone', async () => {
        listPage.mockResolvedValue({
          pinned: [],
          items: [dialog('1', { project: KOLOS, repo: branch({ state: 'merged' }) })],
          nextCursor: null,
        })
        const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
        render(
          <QueryClientProvider client={queryClient}>
            <h2 id="project-chats">Чаты проекта</h2>
            <ProjectChats projectId={KOLOS.id} labelledBy="project-chats" empty={null} />
          </QueryClientProvider>,
        )
        const merged = await screen.findByText('принято в основную ветку')
        expect(merged.closest('a')?.textContent).toContain('Поменять цену капучино')
        // The name of the project they all share is not repeated.
        expect(screen.queryByText('Колос')).toBeNull()
        expect(listPage).toHaveBeenCalledWith({ projectId: KOLOS.id })
      })
    })

    it('offers no «Убрать из проекта» to a chat outside projects', async () => {
      listPage.mockResolvedValue({ pinned: [], items: [dialog('1')], nextCursor: null })
      showList()
      fireEvent.click(await screen.findByRole('button', { name: /Действия с чатом/ }))
      expect(screen.getByRole('menuitem', { name: 'Перенести в проект…' })).toBeTruthy()
      expect(screen.queryByRole('menuitem', { name: 'Убрать из проекта' })).toBeNull()
    })
  })

  it('open «Архив» from the bottom in a window, read it only then, and restore a chat', async () => {
    listPage.mockImplementation(async (input) =>
      (input as { view?: string }).view === 'archive'
        ? {
            pinned: [],
            items: [dialog('5', { title: 'Старый чат', archived: true })],
            nextCursor: null,
          }
        : { pinned: [], items: [dialog('1')], nextCursor: null },
    )
    archive.mockResolvedValue({ archived: false })
    showList()
    await screen.findByText('Поменять цену капучино')
    expect(listPage).not.toHaveBeenCalledWith(expect.objectContaining({ view: 'archive' }))
    fireEvent.click(screen.getByRole('button', { name: 'Архив' }))
    const window_ = await screen.findByRole('dialog', { name: 'Архив чатов' })
    expect(await within(window_).findByText('Старый чат')).toBeTruthy()
    fireEvent.click(within(window_).getByRole('button', { name: 'Восстановить' }))
    await waitFor(() => expect(archive).toHaveBeenCalled())
    expect(archive.mock.calls[0]![0]).toEqual({ taskId: dialog('5').id, archived: false })
    expect(await within(window_).findByText('Чат вернулся в список.')).toBeTruthy()
  })

  it('«Поиск чатов» shows the latest chats, then searches by the words once they rest', async () => {
    listPage.mockResolvedValue({ pinned: [], items: [dialog('1')], nextCursor: null })
    search.mockResolvedValue({ items: [] })
    const onClose = vi.fn()
    render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <SearchDialog open onClose={onClose} />
      </QueryClientProvider>,
    )
    const window_ = await screen.findByRole('dialog', { name: 'Поиск чатов' })
    expect(await within(window_).findByText('Поменять цену капучино')).toBeTruthy()
    const field = within(window_).getByRole('searchbox', { name: 'Найти чат' })
    // One cross of the field's own, and only over words (docs/plan/79, П2).
    expect(within(window_).queryByRole('button', { name: 'Очистить поиск' })).toBeNull()
    fireEvent.change(field, { target: { value: 'капучино' } })
    await waitFor(() => expect(search).toHaveBeenCalledWith({ query: 'капучино' }), {
      timeout: 2000,
    })
    expect(await within(window_).findByText(/Ничего не нашлось/)).toBeTruthy()
    fireEvent.click(within(window_).getByRole('button', { name: 'Очистить поиск' }))
    expect((field as HTMLInputElement).value).toBe('')
  })
})

describe('«По проектам» (owner’s request of 19.11.2026)', () => {
  const KOLOS = { id: '0199a3f2-0000-7000-8000-00000000c001', name: 'Колос' }
  const TEA = { id: '0199a3f2-0000-7000-8000-00000000c002', name: 'Магазин чая' }
  const folderLines = () => Array.from(document.querySelectorAll('[data-chat-folder]'))

  beforeEach(() => {
    folders.mockResolvedValue({
      folders: [
        { project: KOLOS, archived: false, count: 2, attention: true },
        { project: TEA, archived: false, count: 1, attention: false },
        { project: null, archived: false, count: 3, attention: false },
      ],
    })
    listPage.mockImplementation(async (input) => {
      const { projectId } = input as { projectId?: string }
      if (projectId === KOLOS.id)
        return {
          pinned: [dialog('9', { title: 'Закреплённый в Колосе', project: KOLOS, pinned: true })],
          items: [dialog('1', { title: 'Цены пекарни', project: KOLOS })],
          nextCursor: null,
        }
      if (projectId === 'none')
        return {
          pinned: [],
          items: [dialog('2', { title: 'Письмо поставщику' })],
          nextCursor: null,
        }
      return { pinned: [], items: [dialog('3', { title: 'Чай', project: TEA })], nextCursor: null }
    })
  })

  it('shows a folder per project, «Без проекта» last, and reads a folder only when it opens', async () => {
    showList({ grouped: true })
    const kolos = await screen.findByRole('button', { name: /Колос/ })
    expect(folderLines().map((line) => line.textContent)).toEqual([
      expect.stringContaining('Колос'),
      expect.stringContaining('Магазин чая'),
      expect.stringContaining('Без проекта'),
    ])
    // Closed, a folder says how many chats it holds and that one of them waits for the client.
    expect(kolos.textContent).toContain('2')
    expect(kolos.textContent).toContain('Есть чаты, которые ждут вас')
    expect(listPage).not.toHaveBeenCalled()

    fireEvent.click(kolos)
    expect(kolos.getAttribute('aria-expanded')).toBe('true')
    const chats = await screen.findByRole('list', { name: 'Колос' })
    // Its pinned chats first; the name of the project is not repeated in its own folder.
    expect(
      within(chats)
        .getAllByRole('link')
        .map((link) => link.textContent),
    ).toEqual([
      expect.stringContaining('Закреплённый в Колосе'),
      expect.stringContaining('Цены пекарни'),
    ])
    expect(listPage).toHaveBeenCalledWith({ projectId: KOLOS.id })
    expect(within(chats).queryByText('Колос')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: /Без проекта/ }))
    const none = await screen.findByRole('list', { name: 'Без проекта' })
    expect(within(none).getByText('Письмо поставщику')).toBeTruthy()
    expect(listPage).toHaveBeenCalledWith({ projectId: 'none' })

    fireEvent.click(kolos)
    expect(screen.queryByRole('list', { name: 'Колос' })).toBeNull()
  })

  it('opens the folder of the open chat by itself', async () => {
    head.mockResolvedValue({ project: TEA })
    segment.current = dialog('3').id
    showList({ grouped: true })
    const tea = await screen.findByRole('list', { name: 'Магазин чая' })
    expect(within(tea).getByText('Чай')).toBeTruthy()
    expect(screen.getByRole('button', { name: /Колос/ }).getAttribute('aria-expanded')).toBe(
      'false',
    )
  })

  it('opens the folder of the project the address names, without an open chat', async () => {
    segment.current = 'new'
    address.search = `project=${TEA.id.toUpperCase()}`
    showList({ grouped: true })
    const tea = await screen.findByRole('list', { name: 'Магазин чая' })
    expect(within(tea).getByText('Чай')).toBeTruthy()
    expect(screen.getByRole('button', { name: /Колос/ }).getAttribute('aria-expanded')).toBe(
      'false',
    )
    expect(head).not.toHaveBeenCalled()
  })

  it('opens «Без проекта» for a new chat without a project, as for an open one', async () => {
    segment.current = 'new'
    showList({ grouped: true })
    const none = await screen.findByRole('list', { name: 'Без проекта' })
    expect(within(none).getByText('Письмо поставщику')).toBeTruthy()
    expect(screen.getByRole('button', { name: /Колос/ }).getAttribute('aria-expanded')).toBe(
      'false',
    )
  })

  it('at the root opens «Без проекта» only where the new chat stands beside the list', async () => {
    showList({ grouped: true })
    await screen.findByRole('button', { name: /Без проекта/ })
    expect(screen.getByRole('button', { name: /Без проекта/ }).getAttribute('aria-expanded')).toBe(
      'false',
    )
    cleanup()
    vi.stubGlobal(
      'matchMedia',
      (query: string): MediaQueryList =>
        ({
          matches: true,
          media: query,
          onchange: null,
          addEventListener: () => undefined,
          removeEventListener: () => undefined,
          addListener: () => undefined,
          removeListener: () => undefined,
          dispatchEvent: () => false,
        }) as MediaQueryList,
    )
    try {
      showList({ grouped: true })
      expect(await screen.findByRole('list', { name: 'Без проекта' })).toBeTruthy()
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('opens the only folder there is', async () => {
    folders.mockResolvedValueOnce({
      folders: [{ project: null, archived: false, count: 1, attention: false }],
    })
    showList({ grouped: true })
    expect(await screen.findByRole('list', { name: 'Без проекта' })).toBeTruthy()
  })

  it('offers «+» beside each live project folder to start a new chat in it, not for «Без проекта» or an archived project', async () => {
    const ARCHIVED = { id: '0199a3f2-0000-7000-8000-00000000c003', name: 'Старый сайт' }
    folders.mockResolvedValueOnce({
      folders: [
        { project: KOLOS, archived: false, count: 2, attention: true },
        { project: ARCHIVED, archived: true, count: 1, attention: false },
        { project: null, archived: false, count: 3, attention: false },
      ],
    })
    showList({ grouped: true })
    const kolosNew = await screen.findByRole('link', { name: 'Новый чат в проекте «Колос»' })
    expect(kolosNew.getAttribute('href')).toBe(`/chats/new?project=${KOLOS.id}`)
    // Sibling of the folder button: pressing «+» does not toggle the folder itself.
    const kolosFolder = screen.getByRole('button', { name: /Колос/ })
    expect(kolosFolder.contains(kolosNew)).toBe(false)
    kolosNew.addEventListener('click', (event) => event.preventDefault(), { once: true })
    fireEvent.click(kolosNew)
    expect(kolosFolder.getAttribute('aria-expanded')).toBe('false')
    // Neither an archived project nor «Без проекта» carries «+».
    expect(screen.queryByRole('link', { name: /Старый сайт/ })).toBeNull()
    expect(screen.queryByRole('link', { name: /Без проекта/ })).toBeNull()
    expect(document.querySelectorAll('[data-folder-new-chat]')).toHaveLength(1)
  })

  it('says there are no chats when there are none', async () => {
    folders.mockResolvedValueOnce({ folders: [] })
    showList({ grouped: true })
    expect(
      await screen.findByText('Чатов пока нет. Напишите, что нужно сделать — чат появится здесь.'),
    ).toBeTruthy()
  })
})

describe('the first page read anew (P33.5)', () => {
  const page = (ids: string[], nextCursor: string | null = null): DialogListPage => ({
    pinned: [],
    items: ids.map((id) => dialog(id)),
    nextCursor,
  })

  it('takes the place of the first page of a list of one page', () => {
    const first = page(['1', '2'])
    expect(withFirstPage({ pages: [page(['1'])], pageParams: [null] }, first)).toEqual({
      pages: [first],
      pageParams: [null],
    })
  })

  it('keeps the pages after it while the same chats stand on the first one', () => {
    const second = page(['3'])
    const first = page(['2', '1'], 'c1')
    const merged = withFirstPage(
      { pages: [page(['1', '2'], 'c1'), second], pageParams: [null, 'c1'] },
      first,
    )
    expect(merged?.pages[0]).toBe(first)
    expect(merged?.pages[1]).toBe(second)
  })

  it('asks for the whole list again when other chats stand on the first page now', () => {
    expect(
      withFirstPage(
        { pages: [page(['1', '2'], 'c1'), page(['3'])], pageParams: [null, 'c1'] },
        page(['4', '1'], 'c1'),
      ),
    ).toBeUndefined()
  })
})
