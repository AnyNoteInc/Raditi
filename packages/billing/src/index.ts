// Billing of a workspace: its credit accounts and the ledger, the audit of billing actions, the
// read models of the settings pages, the payment of a tariff and of a credit pack — checkout and
// settlement —, the saved payment method of a tariff, what the customer changes about a tariff
// they have — auto-renewal, the tariff of the next period —, the renewal of a tariff by the
// scheduler of the core role, what an operator does by a command — a refund, auto-renewal
// switched off, the approval of the credit rate with the accounting rates of the models —, the
// credit rate and what it turns into credits, and what the task queue calls — the reserves in
// credits, the charge of a done task from its token usage, the numbers of a turn key's budget —,
// which nothing calls before P12.
// Billing is kept for the user's personal workspace, which `findPersonalWorkspace` of @repo/db
// finds and `ensurePersonalWorkspaceWithGift` creates: `ensurePersonalWorkspace` of @repo/db
// together with the gift of the registration.

export {
  autoRenewalAuditActions,
  stopAutoRenewalByOperator,
  stopRenewalRefusals,
  type OperatorAutoRenewalStop,
} from './auto-renewal.ts'
export { writeBillingAudit } from './audit.ts'
export { startCheckout, startPackCheckout, startPastDuePayment, syncOrder } from './checkout.ts'
export {
  approveCreditRate,
  creditRateAuditActions,
  parseCreditRates,
  type CreditRatePreview,
  type CreditRateRefusal,
  type CreditRatesProblem,
} from './credit-rate-approval.ts'
export { getCreditConversion } from './credit-conversion.ts'
export { creditRateStatus } from './credit-rate.ts'
export type { BillingDeps } from './deps.ts'
export {
  autoRenewalCancelSchema,
  autoRenewalResumeSchema,
  checkoutRequestSchema,
  checkoutSchema,
  creditConversionSchema,
  creditsOverviewSchema,
  endedSubscriptionSchema,
  orderSyncSchema,
  packSchema,
  paymentMethodChangeSchema,
  paymentMethodSyncSchema,
  paymentMethodUnlinkSchema,
  paymentsPageSchema,
  paymentsQuerySchema,
  planChangeRequestSchema,
  planSchema,
  renewalChargeStates,
  subscriptionOverviewSchema,
  subscriptionWaitsSchema,
  usageHistoryPageSchema,
  usageHistoryQuerySchema,
  usageSummarySchema,
  type CreditsOverviewDto,
  type OrderSyncDto,
  type PaymentDto,
  type PaymentMethodSyncDto,
  type PaymentsPageDto,
  type SubscriptionOverviewDto,
  type UsageHistoryPageDto,
  type UsageSummaryDto,
} from './dto.ts'

// `settleTaskCharge`, the posting half of the charge, is not here: `chargeTask` is what the
// queue calls, and the tests of other packages reach the half through `@repo/billing/testing`.
export {
  attemptCreditBudget,
  chargeTask,
  expireTaskHolds,
  extendTaskHolds,
  modelClassPriced,
  newTaskCheck,
  placeCreditHold,
  releaseTask,
  taskChainAttempts,
  type AttemptCreditBudget,
  type ChargedTask,
  type ReturnedTaskHolds,
} from './holds.ts'
export { grantPackCredits, grantTariffCredits } from './ledger.ts'
export {
  paymentMethodAuditActions,
  settlePaymentMethod,
  startPaymentMethodChange,
  syncPaymentMethod,
  unlinkPaymentMethod,
  type PaymentMethodDeps,
} from './payment-method.ts'
export { ensurePersonalWorkspaceWithGift } from './personal-workspace.ts'
export {
  getCreditsOverview,
  getEndedSubscription,
  getPlanOverview,
  getPromisedCreditsOverview,
  getSubscriptionWaits,
  isSignupGiftGranted,
  listPayments,
  listPlans,
  packOfferFor,
} from './read-models.ts'
export {
  closeUnknownCharge,
  listRefundsNeeded,
  MAX_REFUNDS_NEEDED,
  operatorActionSchema,
  refundAuditActions,
  refundOrder,
  refundRefusals,
  settleRefund,
  type OrderRefund,
  type RefundNeeded,
  type UnappliedRefundOption,
  type UnknownCharge,
} from './refund.ts'
export {
  chargeRenewals,
  endPeriods,
  renewalJobAuditActions,
  renewalJobs,
  renewalOutcomes,
  sendRenewalNotices,
  settleStuckOrders,
  type RenewalDeps,
  type RenewalFailureReport,
  type RenewalJob,
  type RenewalPass,
} from './renewal.ts'
export { isRenewalOrder, renewalKey } from './renewal-order.ts'
export {
  paymentLetterKey,
  refundReasons,
  renewalAuditActions,
  settleOrder,
  settleOrderByPaymentId,
  settlementAuditActions,
  type OrderSettlement,
} from './settlement.ts'
export {
  cancelAutoRenew,
  cancelPlanChange,
  resumeAutoRenew,
  schedulePlanChange,
  subscriptionChangeAuditActions,
} from './subscription-changes.ts'
export { getUsageActivity, usageActivityQuerySchema, usageActivitySchema } from './activity.ts'
export { getUsageSummary, listUsageHistory, promisedUsage } from './usage.ts'
export { requireFreeModelRequest } from './free-model.ts'
