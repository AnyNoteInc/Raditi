import { describe, expect, it } from 'vitest'
import { isDomainError } from '../errors.ts'
import {
  billingCreditRateMissing,
  billingCreditsHeld,
  billingDailyLimitReached,
  billingNotEnoughCredits,
  billingTaskNeedsSubscription,
  taskRefusal,
  taskRefusalCodes,
  taskRefusalDetailsSchema,
  type TaskRefusalDetails,
  type TaskRefusalReason,
} from './errors.ts'

describe('the refusal of a task', () => {
  const details = (reason: TaskRefusalReason, spendable = 3, held = 0, needed = 5) => ({
    reason,
    spendable,
    held,
    needed,
  })

  it.each([
    ['gift_spent', 'BILLING_TASK_NEEDS_SUBSCRIPTION', 402],
    ['gift_below_start', 'BILLING_TASK_NEEDS_SUBSCRIPTION', 402],
    ['empty', 'BILLING_NOT_ENOUGH_CREDITS', 402],
    ['below_start', 'BILLING_NOT_ENOUGH_CREDITS', 402],
    ['held', 'BILLING_CREDITS_HELD', 409],
    ['daily_limit', 'BILLING_DAILY_LIMIT_REACHED', 409],
    ['window_limit', 'BILLING_WINDOW_LIMIT_REACHED', 429],
    ['past_due', 'BILLING_TASK_NEEDS_SUBSCRIPTION', 402],
    ['rate_missing', 'BILLING_CREDIT_RATE_MISSING', 503],
  ] as const)('%s maps to %s (%i)', (reason, code, httpStatus) => {
    const error = taskRefusal(details(reason))
    expect(isDomainError(error)).toBe(true)
    expect(error).toMatchObject({ name: 'DomainError', code, httpStatus, details: details(reason) })
  })

  it('strips extra verdict fields and attaches day numbers only to daily_limit', () => {
    const heldVerdict = { allowed: false, ...details('held', 2, 90, 5), launchesToday: 4 }
    const heldError = taskRefusal(heldVerdict)
    expect(heldError.details).toEqual({ reason: 'held', spendable: 2, held: 90, needed: 5 })
    expect(taskRefusalDetailsSchema.safeParse(heldError.details).success).toBe(true)
    expect(taskRefusalDetailsSchema.safeParse(heldVerdict).success).toBe(false)

    const dayVerdict = {
      allowed: false,
      ...details('daily_limit', 255, 45, 5),
      spendableNow: 3,
      today: { limit: 50, charged: 2, held: 45, used: 47, room: 3, left: 3 },
    }
    const dayError = taskRefusal(dayVerdict)
    expect(dayError.details).toEqual({
      ...details('daily_limit', 255, 45, 5),
      spendableNow: 3,
      day: { limit: 50, used: 47 },
    })
    expect(taskRefusal(dayError.details as TaskRefusalDetails).details).toEqual(dayError.details)

    const today = { limit: 50, used: 50 }
    expect(
      taskRefusal({ ...details('below_start', 3, 0, 5), spendableNow: 3, today }).details,
    ).toEqual(details('below_start', 3, 0, 5))
    expect(
      taskRefusal({ ...details('daily_limit', 9, 0, 5), today: { limit: null, used: 0 } }).details,
    ).toEqual(details('daily_limit', 9, 0, 5))
    expect(
      taskRefusalDetailsSchema.safeParse({ ...details('held'), day: { limit: 50, used: 50 } })
        .success,
    ).toBe(false)
    expect(
      taskRefusalDetailsSchema.safeParse({ ...details('held'), spendableNow: 1 }).success,
    ).toBe(false)
  })

  it.each<[string, unknown]>([
    ['unknown reason', details('no_credits' as TaskRefusalReason)],
    ['missing field', { reason: 'empty', spendable: 0, held: 0 }],
    ['fractional credit', details('below_start', 2.5)],
    ['negative number', details('held', 0, -1)],
    ['zero day limit', { ...details('daily_limit'), day: { limit: 0, used: 0 } }],
    ['negative spendableNow', { ...details('daily_limit'), spendableNow: -1 }],
    ['null', null],
  ])('returns BAD_REQUEST for invalid details (%s)', (_name, given) => {
    const error = taskRefusal(given as TaskRefusalDetails)
    expect(error).toMatchObject({ name: 'DomainError', code: 'BAD_REQUEST', httpStatus: 400 })
    expect(error.details).toBeUndefined()
  })

  it('keeps details consistent across dedicated refusal factories', () => {
    const refusals = [
      [billingTaskNeedsSubscription, 'gift_spent'],
      [billingNotEnoughCredits, 'empty'],
      [billingDailyLimitReached, 'daily_limit'],
      [billingCreditsHeld, 'held'],
      [billingCreditRateMissing, 'rate_missing'],
    ] as const
    for (const [factory, reason] of refusals) {
      const error = factory(details(reason))
      expect(error.code).toBe(taskRefusalCodes[reason])
      expect(error.details).toEqual(details(reason))
    }
  })
})
