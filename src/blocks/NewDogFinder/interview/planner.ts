import { CRITERIA, CRITERION_GROUPS, type CriterionGroup } from './criteria'
import { groupCredit, hasStatedWeightedField } from './fields'
import type { CriteriaState, CriterionAnswer, InterviewState } from './types'

export const MAX_QUESTIONS = 3

const IMPORTANCE_MULTIPLIER: Record<CriterionAnswer['importance'], number> = { high: 1.5, normal: 1, low: 0.6 }

const HARD_GROUPS = CRITERION_GROUPS.filter((g) => CRITERIA[g].tier === 'hard')
const STRONG_GROUPS = CRITERION_GROUPS.filter((g) => CRITERIA[g].tier === 'strong')

/** Weighted partial-credit coverage, 0-100, rounded to two decimal places. */
export const computeCoverage = (criteria: CriteriaState): number => {
  const total = CRITERION_GROUPS.reduce((sum, g) => sum + CRITERIA[g].weight * groupCredit(g, criteria[g]), 0)
  return Math.round(total * 100) / 100
}

/** Question bands: how many follow-ups a given coverage calls for. */
export const questionsFor = (coverage: number): number => {
  if (coverage >= 95) return 0
  if (coverage >= 70) return 1
  if (coverage >= 60) return 2
  return 3
}

const strongPreferenceStated = (state: InterviewState): boolean =>
  STRONG_GROUPS.some((g) => hasStatedWeightedField(g, state.criteria[g]))

/** Short circuit to zero questions: every hard filter fully stated, plus one stated strong and one stated soft preference. */
export const canSkipQuestions = (state: InterviewState): boolean =>
  HARD_GROUPS.every((g) => state.criteria[g].status === 'stated') &&
  strongPreferenceStated(state) &&
  hasStatedWeightedField('softPrefs', state.criteria.softPrefs)

const allowedQuestions = (state: InterviewState): number =>
  canSkipQuestions(state) ? 0 : questionsFor(state.coverage)

export const initialBudget = (state: InterviewState): number => Math.min(MAX_QUESTIONS, allowedQuestions(state))

export const remainingQuestions = (state: InterviewState): number => {
  if (state.questionBudget === null) return 0
  const left = Math.min(state.questionBudget, MAX_QUESTIONS) - state.asked.length
  return Math.max(0, Math.min(left, allowedQuestions(state)))
}

export type RankedGroup = { group: CriterionGroup; gain: number }

/** Unasked, not fully covered groups, highest expected coverage gain first. */
export const rankGroups = (state: InterviewState): RankedGroup[] => {
  const asked = new Set(state.asked.map((a) => a.group))
  return CRITERION_GROUPS.map((group) => ({ group, credit: groupCredit(group, state.criteria[group]) }))
    .filter(({ group, credit }) => !asked.has(group) && credit < 1)
    .map(({ group, credit }) => {
      const gain = CRITERIA[group].weight * (1 - credit) * IMPORTANCE_MULTIPLIER[state.criteria[group].importance]
      return { group, gain: Math.round(gain * 100) / 100 }
    })
    .sort((a, b) => b.gain - a.gain || CRITERIA[b.group].weight - CRITERIA[a.group].weight)
}

/** No strong preference stated or asked yet, so one question slot is held for it. */
const strongRuleActive = (state: InterviewState): boolean =>
  !strongPreferenceStated(state) && !state.asked.some((a) => a.tier === 'strong')

const softEligible = (state: InterviewState): boolean => {
  const soft = state.criteria.softPrefs
  return soft.status !== 'stated' && soft.importance !== 'low' && !state.asked.some((a) => a.group === 'softPrefs')
}

export const chooseNextGroup = (state: InterviewState): CriterionGroup | null => {
  const ranked = rankGroups(state)
  if (ranked.length === 0) return null

  const unknownHard = ranked.find(
    (r) => CRITERIA[r.group].tier === 'hard' && state.criteria[r.group].status === 'unknown',
  )
  if (unknownHard) return unknownHard.group

  const bestStrong = ranked.find((r) => CRITERIA[r.group].tier === 'strong')?.group
  const reserved: CriterionGroup[] = []
  if (strongRuleActive(state) && bestStrong) reserved.push(bestStrong)
  if (softEligible(state)) reserved.push('softPrefs')

  const remaining = remainingQuestions(state)
  if (remaining <= reserved.length) {
    if (state.questionBudget === 1 && reserved.length === 2) return reserved[0]!
    return reserved[reserved.length - remaining]!
  }
  return ranked[0]!.group
}

export type TurnAction = { type: 'ask'; group: CriterionGroup } | { type: 'recommend' }

/**
 * Advances the interview after the latest answer has been merged.
 * The budget is fixed after the first answer; later turns can only end the interview early.
 */
export const planTurn = (input: InterviewState): { state: InterviewState; action: TurnAction } => {
  const state: InterviewState = { ...input, coverage: computeCoverage(input.criteria) }

  if (state.stage === 'opening') {
    state.questionBudget = initialBudget(state)
    state.stage = 'questioning'
  }

  if (state.stage === 'questioning' && remainingQuestions(state) > 0) {
    const group = chooseNextGroup(state)
    if (group) {
      return {
        state: {
          ...state,
          asked: [...state.asked, { group, tier: CRITERIA[group].tier }],
          pendingGroup: group,
        },
        action: { type: 'ask', group },
      }
    }
  }

  return { state: { ...state, stage: 'complete', pendingGroup: null }, action: { type: 'recommend' } }
}
