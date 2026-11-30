import { z } from 'zod'

/**
 * What the platform spends in a month that the database does not see by itself — the database
 * enum OperatingCostCategory (docs/plan/110, ЭК10). `model_plan` and `model_api` are the facts
 * that replace the dashboards' estimates of the model (ЭК7, ЭК8), `payment_fee` and `tax` — of
 * the fee and the tax (ЭК5, ЭК6).
 */
export const operatingCostCategories = [
  'model_plan',
  'model_api',
  'infra',
  'payment_fee',
  'tax',
  'marketing',
  'team',
  'other',
] as const
export const operatingCostCategorySchema = z.enum(operatingCostCategories)
export type OperatingCostCategory = z.infer<typeof operatingCostCategorySchema>

/** A month as the operator writes it, `2026-11`. */
export const costMonthSchema = z
  .string()
  .regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'месяц пишется как 2026-11')

/**
 * Roubles as the operator writes them: a string, zero or more, at most two decimals and twelve
 * integer digits (DECIMAL(14,2)). A comma is taken for the decimal point. Never a number (rule 8).
 */
export const costAmountSchema = z
  .string()
  .transform((value) => value.trim().replace(',', '.'))
  // Zero is allowed: «model_api 0» says the API is paid inside the plan (ЭК15), and the dashboards
  // then stop estimating it.
  .pipe(z.string().regex(/^\d{1,12}(\.\d{1,2})?$/, 'сумма в рублях: 1472 или 1472.50'))

export const operatingCostInputSchema = z.strictObject({
  month: costMonthSchema,
  category: operatingCostCategorySchema,
  amount: costAmountSchema,
  account: z.string().min(1).max(255).optional(),
  note: z.string().trim().min(1).max(500).optional(),
})
export type OperatingCostInput = z.infer<typeof operatingCostInputSchema>

/** The first day of the month as the DATE column holds it. */
export function costMonthStart(month: string): Date {
  const parsed = costMonthSchema.parse(month)
  return new Date(`${parsed}-01T00:00:00.000Z`)
}
