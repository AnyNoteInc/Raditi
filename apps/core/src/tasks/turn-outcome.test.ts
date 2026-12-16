import {
  DomainError,
  feedQuestionPayloadSchema,
  snapshotHasCredential,
  type TurnResult,
} from '@repo/domain'
import { describe, expect, it } from 'vitest'

import {
  agentQuestionOf,
  agentWords,
  ceilingQuestionOf,
  causeOf,
  failureFactsOf,
  feedFailureOf,
} from './turn-outcome.ts'

const result = (patch: Partial<TurnResult> = {}): TurnResult => ({
  summary: 'Поменял телефон в шапке',
  change_type: 'code',
  client_message: 'Телефон в шапке заменён.',
  files_changed: ['header.php'],
  questions: [],
  needs_approval: false,
  risk: 'low',
  ...patch,
})

describe('feedFailureOf', () => {
  it('maps error codes to the client catalogue and anything unknown to technical', () => {
    expect(feedFailureOf({ errorCode: 'PUBLICATION_TOO_LARGE', policyFlagged: false })).toBe(
      'too_large',
    )
    expect(feedFailureOf({ errorCode: 'PUBLICATION_FORBIDDEN', policyFlagged: false })).toBe(
      'forbidden_change',
    )
    expect(feedFailureOf({ errorCode: 'PUBLICATION_SECRET', policyFlagged: false })).toBe(
      'secret_found',
    )
    // Its own words, not those of a repository too large (ревью C12).
    expect(feedFailureOf({ errorCode: 'REPOSITORY_UNSUPPORTED', policyFlagged: false })).toBe(
      'repo_unsupported',
    )
    // The repository of a pass (docs/plan/84-projects.md, ПР12, «Сбой подготовки»).
    expect(feedFailureOf({ errorCode: 'REPOSITORY_TOO_LARGE', policyFlagged: false })).toBe(
      'repo_too_large',
    )
    expect(feedFailureOf({ errorCode: 'REPO_UNREACHABLE', policyFlagged: false })).toBe(
      'repo_unreachable',
    )
    expect(feedFailureOf({ errorCode: 'GIT_CONNECTION_REAUTH', policyFlagged: false })).toBe(
      'repo_reauth',
    )
    expect(feedFailureOf({ errorCode: 'ARTIFACT_COMMENTS_WITHDRAWN', policyFlagged: false })).toBe(
      'notes_unavailable',
    )
    expect(feedFailureOf({ errorCode: 'SITE_HELD', policyFlagged: false })).toBe('site_held')
    expect(feedFailureOf({ errorCode: 'CROSS_BORDER_NOT_CLEARED', policyFlagged: false })).toBe(
      'not_accepted',
    )
    expect(feedFailureOf({ errorCode: 'LLM_PRICE_MISSING', policyFlagged: false })).toBe(
      'not_accepted',
    )
    expect(feedFailureOf({ errorCode: 'LLM_GATEWAY_UNAVAILABLE', policyFlagged: false })).toBe(
      'unavailable',
    )
    // A task with a repository on a core without git (docs/plan/57-browser-tasks.md, Б7).
    expect(feedFailureOf({ errorCode: 'GIT_NOT_CONFIGURED', policyFlagged: false })).toBe(
      'unavailable',
    )
    expect(feedFailureOf({ errorCode: 'SOMETHING_NEW', policyFlagged: false })).toBe('technical')
    expect(feedFailureOf({ policyFlagged: false })).toBe('technical')
  })

  it('puts the policy mark first, then a named reason, then the code', () => {
    expect(feedFailureOf({ errorCode: 'PUBLICATION_SECRET', policyFlagged: true })).toBe(
      'content_refused',
    )
    expect(
      feedFailureOf({
        errorCode: 'SNAPSHOT_NOT_WRITTEN',
        detailReason: 'snapshot_credential',
        policyFlagged: false,
      }),
    ).toBe('secret_found')
    // No turn runs out of time any more (plan 70, ВР1): a step after the agent that did is ours.
    expect(feedFailureOf({ journalReason: 'timeout', policyFlagged: false })).toBe('technical')
    expect(feedFailureOf({ journalReason: 'publication_ambiguous', policyFlagged: false })).toBe(
      'site_held',
    )
    // A journal that only says the run failed does not hide what the error says.
    expect(
      feedFailureOf({
        errorCode: 'PUBLICATION_FORBIDDEN',
        journalReason: 'run_failed',
        policyFlagged: false,
      }),
    ).toBe('forbidden_change')
  })

  it('takes only the code and the named reason of an error, never its message', () => {
    expect(failureFactsOf(snapshotHasCredential())).toEqual({
      errorCode: 'SNAPSHOT_NOT_WRITTEN',
      detailReason: 'snapshot_credential',
    })
    expect(failureFactsOf(new DomainError('X', 'secret text', 500))).toEqual({ errorCode: 'X' })
    expect(failureFactsOf(new Error('boom'))).toEqual({})
  })

  it('names the cause of a log line by codes and class, never by the message', () => {
    expect(causeOf(snapshotHasCredential())).toBe('SNAPSHOT_NOT_WRITTEN/snapshot_credential')
    expect(causeOf(new DomainError('X', 'secret text', 500))).toBe('X')
    expect(causeOf(new TypeError('secret text'))).toBe('TypeError')
    expect(causeOf('secret text')).toBe('unknown')
  })
})

describe('agentQuestionOf', () => {
  it('builds a question row the write schema takes', () => {
    const question = agentQuestionOf(
      result({ questions: ['Какой номер поставить?', 'Нужен ли код города?'] }),
      2,
    )
    expect(question).toEqual({
      v: 1,
      kind: 'agent',
      turn: 2,
      intro: 'Телефон в шапке заменён.',
      questions: [
        { text: 'Какой номер поставить?', options: [] },
        { text: 'Нужен ли код города?', options: [] },
      ],
    })
    expect(feedQuestionPayloadSchema.safeParse(question).success).toBe(true)
  })

  it('keeps an intro up to feedLimits.intro characters', () => {
    const intro = 'а'.repeat(2500)
    const question = agentQuestionOf(
      result({ client_message: intro, questions: ['Подтвердите?'] }),
      1,
    )
    expect(question).toMatchObject({ kind: 'agent', intro })
    expect(feedQuestionPayloadSchema.safeParse(question).success).toBe(true)
  })

  it('is null without a readable question: the result is read as an answer', () => {
    expect(agentQuestionOf(result(), 1)).toBeNull()
    expect(agentQuestionOf(result({ questions: ['​'] }), 1)).toBeNull()
    expect(agentWords('​​', 100)).toBeNull()
  })
})

describe('ceilingQuestionOf', () => {
  // The reserve of an attempt is one credit (КР5–КР8): what bounds a pass is what the client has.
  const facts = {
    chainAttempts: 1,
    reserved: 1,
    used: '44.2',
    customerLeftRub: '0',
    spendableNow: 0,
  }

  it('says the client credits ran out when nothing is left to pay with, the work rounded up', () => {
    const question = ceilingQuestionOf(facts, 3)
    expect(question).toEqual({
      v: 1,
      kind: 'ceiling',
      turn: 3,
      reason: 'credits',
      spent: 45,
      held: 45,
      left: 0,
    })
    expect(feedQuestionPayloadSchema.safeParse(question).success).toBe(true)
    // Credits that look free but are owed or spent already: the client has nothing left.
    expect(ceilingQuestionOf({ ...facts, spendableNow: 10 }, 1).reason).toBe('credits')
  })

  it('says the pass reached the technical guard of a key while the client could continue', () => {
    expect(ceilingQuestionOf({ ...facts, customerLeftRub: '12.50', spendableNow: 30 }, 1)).toEqual({
      v: 1,
      kind: 'ceiling',
      turn: 1,
      reason: 'step',
      spent: 45,
      held: 75,
      left: 30,
    })
  })

  it('says the attempts are used up at the third attempt of the chain', () => {
    expect(ceilingQuestionOf({ ...facts, chainAttempts: 3 }, 1).reason).toBe('attempts')
    // A retry after a failure started a new chain: its attempt number is not what counts.
    expect(ceilingQuestionOf({ ...facts, chainAttempts: 1 }, 1).reason).toBe('credits')
  })
})
