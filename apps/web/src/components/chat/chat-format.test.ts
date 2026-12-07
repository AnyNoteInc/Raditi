import { describe, expect, it } from 'vitest'

import { dialogGroups, feedTime, fileSizeText, listTime } from './chat-format'
import type { DialogListItem } from './chat-types'

const NBSP = ' '
const now = new Date('2026-10-17T12:00:00.000Z')

function dialog(id: string, status: DialogListItem['status'], createdAt: string): DialogListItem {
  return {
    id,
    title: id,
    status,
    answered: false,
    rewound: false,
    failed: false,
    createdAt: new Date(createdAt),
    updatedAt: new Date(createdAt),
    pinned: false,
    archived: false,
    telegram: false,
    project: null,
    schedule: null,
    repo: null,
  }
}

describe('times of the chat', () => {
  it('names the clock today and the day before, by Moscow time', () => {
    expect(feedTime(new Date('2026-10-17T09:40:00.000Z'), now)).toBe('12:40')
    expect(feedTime(new Date('2026-10-16T09:40:00.000Z'), now)).toBe(`16${NBSP}октября, 12:40`)
    // 23:30 in UTC is already the next day in Moscow.
    expect(listTime(new Date('2026-10-16T21:30:00.000Z'), now)).toBe('00:30')
    expect(listTime(new Date('2026-10-15T09:40:00.000Z'), now)).toBe(`15${NBSP}октября`)
  })
})

describe('dialogGroups', () => {
  it('puts the dialogs that wait for the client first, then today and earlier', () => {
    const groups = dialogGroups(
      [
        dialog('a', 'running', '2026-10-17T08:00:00.000Z'),
        dialog('b', 'awaiting_approval', '2026-10-10T08:00:00.000Z'),
        dialog('c', 'done', '2026-10-10T08:00:00.000Z'),
        dialog('d', 'awaiting_user', '2026-10-17T07:00:00.000Z'),
      ],
      now,
    )
    expect(groups.map((group) => [group.label, group.items.map((item) => item.id)])).toEqual([
      ['Ждёт вашего решения', ['b', 'd']],
      ['Сегодня', ['a']],
      ['Ранее', ['c']],
    ])
  })

  it('keeps a dialog whose agent only answered out of the dialogs that wait (26.10.2026)', () => {
    const answered = { ...dialog('e', 'awaiting_user', '2026-10-17T06:00:00.000Z'), answered: true }
    expect(dialogGroups([answered], now).map((group) => group.key)).toEqual(['today'])
  })

  // The owner, 06.11.2026: a failure has nothing to confirm — it is not among the dialogs that wait.
  it('keeps a dialog whose last pass failed out of the dialogs that wait', () => {
    const open = { ...dialog('f', 'awaiting_user', '2026-10-17T06:00:00.000Z'), failed: true }
    const kept = { ...dialog('g', 'awaiting_approval', '2026-10-10T06:00:00.000Z'), failed: true }
    expect(dialogGroups([open, kept], now).map((group) => [group.key, group.items.length])).toEqual(
      [
        ['today', 1],
        ['earlier', 1],
      ],
    )
  })

  it('leaves out an empty group', () => {
    expect(
      dialogGroups([dialog('a', 'done', '2026-10-17T08:00:00.000Z')], now).map((g) => g.key),
    ).toEqual(['today'])
  })
})

describe('fileSizeText', () => {
  it('reads bytes, kilobytes and megabytes', () => {
    expect(fileSizeText(512)).toBe('512 байт')
    expect(fileSizeText(12 * 1024)).toBe('12 КБ')
    expect(fileSizeText(1.4 * 1024 * 1024)).toBe('1,4 МБ')
  })
})
