import { notFound } from '@repo/domain'
import { describe, expect, it } from 'vitest'

import {
  costLine,
  costsFailure,
  parseCostsArguments,
  runCostsCommand,
  totalsLines,
} from './costs-cli.ts'

describe('ops:costs and ops:internal arguments (plan 110)', () => {
  it('reads an add with every option, the amount as a string', () => {
    expect(
      parseCostsArguments('costs', [
        '--',
        'add',
        '--month',
        '2026-11',
        '--category',
        'model_plan',
        '--amount',
        '1472,50',
        '--account',
        'zai-coding-1',
        '--note',
        'Lite',
        '--operator',
        'victor',
      ]),
    ).toEqual({
      command: 'costs',
      help: false,
      value: {
        action: 'add',
        month: '2026-11',
        category: 'model_plan',
        amount: '1472.50',
        account: 'zai-coding-1',
        note: 'Lite',
        operator: 'victor',
      },
    })
  })

  it('refuses an add without its month, category or amount, or with a bad amount', () => {
    const add = ['add', '--month', '2026-11', '--category', 'infra', '--amount']
    expect(parseCostsArguments('costs', [...add, '0']).help).toBe(false)
    expect(() => parseCostsArguments('costs', [...add, '-10'])).toThrow(/--help/)
    expect(() => parseCostsArguments('costs', [...add, '1.001'])).toThrow(/--help/)
    expect(() => parseCostsArguments('costs', add.slice(0, 5))).toThrow(/--help/)
    expect(() =>
      parseCostsArguments('costs', [
        'add',
        '--month',
        '2026-11',
        '--category',
        'salary',
        '--amount',
        '1',
      ]),
    ).toThrow(/--help/)
    expect(() => parseCostsArguments('costs', [...add, '1', '--amount', '2'])).toThrow(/--help/)
  })

  it('asks remove for --yes and a UUID, list for nothing but a month', () => {
    const id = '0194a3c0-0000-7000-8000-000000000001'
    expect(parseCostsArguments('costs', ['remove', id, '--yes']).help).toBe(false)
    expect(() => parseCostsArguments('costs', ['remove', id])).toThrow(/--help/)
    expect(() => parseCostsArguments('costs', ['remove', 'not-a-uuid', '--yes'])).toThrow(/--help/)
    expect(parseCostsArguments('costs', ['list'])).toEqual({
      command: 'costs',
      help: false,
      value: { action: 'list' },
    })
    expect(() => parseCostsArguments('costs', ['list', '--amount', '1'])).toThrow(/--help/)
    expect(() => parseCostsArguments('costs', ['drop'])).toThrow(/--help/)
  })

  it('reads ops:internal as a workspace and on or off', () => {
    const id = '0194A3C0-0000-7000-8000-000000000001'
    expect(parseCostsArguments('internal', [id, 'on'])).toEqual({
      command: 'internal',
      help: false,
      value: { workspace: id.toLowerCase(), state: 'on' },
    })
    expect(() => parseCostsArguments('internal', [id, 'yes'])).toThrow(/--help/)
    expect(() => parseCostsArguments('internal', [id])).toThrow(/--help/)
  })

  it('prints help without touching the environment', async () => {
    let printed = ''
    await runCostsCommand('costs', ['--help'], {}, (text) => (printed += text))
    expect(printed).toContain('ops:costs -- add')
    expect(printed).toContain('model_api — модель, API по выписке')
  })

  it('asks for APP_ENV before connecting', async () => {
    await expect(runCostsCommand('costs', ['list'], {}, () => undefined)).rejects.toThrow(/APP_ENV/)
  })
})

describe('ops:costs output', () => {
  it('prints the month category by category with the sum the database added up', () => {
    expect(
      totalsLines('2026-11', {
        categories: [
          { category: 'model_plan', amount: '1472.10', entries: 1 },
          { category: 'infra', amount: '0.20', entries: 2 },
        ],
        total: '1472.30',
      }),
    ).toEqual([
      'Расходы за 2026-11:',
      '  модель, план: 1472.10 ₽ (записей: 1)',
      '  серверы и сервисы: 0.20 ₽ (записей: 2)',
      '  всего: 1472.30 ₽',
    ])
    expect(totalsLines('2026-12', { categories: [], total: '0.00' })).toEqual([
      'Расходы за 2026-12: записей нет.',
    ])
  })

  it('names a cost by id, month, category, amount, account and note', () => {
    expect(
      costLine({
        id: 'id-1',
        month: '2026-11',
        category: 'model_api',
        amount: '50.00',
        account: 'zai-api-1',
        note: 'выписка',
        createdBy: 'victor',
        createdAt: new Date(),
      }),
    ).toBe('id-1  2026-11  модель, API по выписке: 50.00 ₽, аккаунт zai-api-1 — выписка')
  })

  it('turns refusals into fixed texts and hides anything else', () => {
    expect(costsFailure(notFound('OPERATING_COST_ACCOUNT_NOT_FOUND')).message).toBe(
      'Аккаунт модели с таким именем не найден. Записи не изменены.',
    )
    expect(costsFailure(new Error('postgresql://raditi:secret@db')).message).not.toContain('secret')
  })
})
