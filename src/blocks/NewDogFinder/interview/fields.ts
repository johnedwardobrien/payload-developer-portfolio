import { FIELD_WEIGHTS, type CriterionGroup } from './criteria'
import type { CriterionAnswer } from './types'

export const isKnown = (value: unknown): boolean =>
  Array.isArray(value) ? value.length > 0 : value !== undefined && value !== 'unknown'

const weightedFields = (group: CriterionGroup): [string, number][] =>
  Object.entries(FIELD_WEIGHTS[group]).filter(([, weight]) => weight > 0)

const fieldValue = (answer: CriterionAnswer, field: string): unknown =>
  (answer.values as Record<string, unknown>)[field]

export const isFieldStated = (answer: CriterionAnswer, field: string): boolean =>
  answer.statedFields.includes(field) && isKnown(fieldValue(answer, field))

/** Stated only when every weighted field was said directly; any known field makes it implied. */
export const deriveStatus = (group: CriterionGroup, answer: CriterionAnswer): CriterionAnswer['status'] => {
  if (weightedFields(group).every(([field]) => isFieldStated(answer, field))) return 'stated'
  return Object.values(answer.values).some(isKnown) ? 'implied' : 'unknown'
}

/** 0-1 partial credit: each weighted field counts fully when stated and half when only implied. */
export const groupCredit = (group: CriterionGroup, answer: CriterionAnswer): number =>
  weightedFields(group).reduce((sum, [field, weight]) => {
    if (isFieldStated(answer, field)) return sum + weight
    return isKnown(fieldValue(answer, field)) ? sum + weight * 0.5 : sum
  }, 0)

export const hasStatedWeightedField = (group: CriterionGroup, answer: CriterionAnswer): boolean =>
  weightedFields(group).some(([field]) => isFieldStated(answer, field))

/** Weighted fields not yet stated: unknown ones first, then implied-only, each ordered by weight. */
export const missingFields = (group: CriterionGroup, answer: CriterionAnswer): string[] => {
  const pending = weightedFields(group)
    .filter(([field]) => !isFieldStated(answer, field))
    .sort((a, b) => b[1] - a[1])
  return [
    ...pending.filter(([field]) => !isKnown(fieldValue(answer, field))),
    ...pending.filter(([field]) => isKnown(fieldValue(answer, field))),
  ].map(([field]) => field)
}
