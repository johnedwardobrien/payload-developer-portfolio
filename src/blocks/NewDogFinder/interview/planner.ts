import { CRITERIA, CRITERION_GROUPS, type CriterionGroup } from './criteria'
import type { CriteriaState, CriterionAnswer, InterviewState } from './types'

export const COVERAGE_TARGET = 80
export const MAX_QUESTIONS = 3

const STATUS_CREDIT: Record<CriterionAnswer['status'], number> = { stated: 1, implied: 0.5, unknown: 0 }
const IMPORTANCE_MULTIPLIER: Record<CriterionAnswer['importance'], number> = { high: 1.5, normal: 1, low: 0.6 }

const HARD_GROUPS = CRITERION_GROUPS.filter((g) => CRITERIA[g].tier === 'hard')
const STRONG_GROUPS = CRITERION_GROUPS.filter((g) => CRITERIA[g].tier === 'strong')

export const credit = (answer: CriterionAnswer): number => STATUS_CREDIT[answer.status]

/** Weighted coverage, 0-100, rounded to one decimal place. */
export const computeCoverage = (criteria: CriteriaState): number => {
  const total = CRITERION_GROUPS.reduce((sum, g) => sum + CRITERIA[g].weight * credit(criteria[g]), 0)
  return Math.round(total * 10) / 10
}

/** Question thresholds: how many follow-ups a given coverage calls for. */
export const questionsFor = (coverage: number): number => {
  if (coverage >= 75) return 0
  if (coverage >= 55) return 1
  if (coverage >= 35) return 2
  return 3
}

const strongPreferenceKnown = (state: InterviewState): boolean =>
  STRONG_GROUPS.some((g) => state.criteria[g].status !== 'unknown')

const strongPreferenceAsked = (state: InterviewState): boolean =>
  state.asked.some((a) => a.tier === 'strong')

const allHardFiltersKnown = (state: InterviewState): boolean =>
  HARD_GROUPS.every((g) => state.criteria[g].status !== 'unknown')

/** Below the 80% target, at least one strong preference should be asked or answered. */
const strongPreferenceRuleActive = (state: InterviewState): boolean =>
  state.coverage < COVERAGE_TARGET && !strongPreferenceKnown(state) && !strongPreferenceAsked(state)

/** 75-79% with no strong preference known: the thresholds say 0, but one strong question closes the gap to 80. */
const needsStrongTopUp = (state: InterviewState): boolean =>
  state.coverage >= 75 && strongPreferenceRuleActive(state)

const allowedByThreshold = (state: InterviewState): number =>
  questionsFor(state.coverage) || (needsStrongTopUp(state) ? 1 : 0)

export const initialBudget = (state: InterviewState): number =>
  Math.min(MAX_QUESTIONS, allowedByThreshold(state))

export const remainingQuestions = (state: InterviewState): number => {
  if (state.questionBudget === null) return 0
  const left = Math.min(state.questionBudget, MAX_QUESTIONS) - state.asked.length
  return Math.max(0, Math.min(left, allowedByThreshold(state)))
}

export type RankedGroup = { group: CriterionGroup; gain: number }

/** Unasked, not fully covered groups, highest expected coverage gain first. */
export const rankGroups = (state: InterviewState): RankedGroup[] => {
  const asked = new Set(state.asked.map((a) => a.group))
  return CRITERION_GROUPS.filter((g) => !asked.has(g) && credit(state.criteria[g]) < 1)
    .map((group) => {
      const answer = state.criteria[group]
      const gain = CRITERIA[group].weight * (1 - credit(answer)) * IMPORTANCE_MULTIPLIER[answer.importance]
      return { group, gain: Math.round(gain * 100) / 100 }
    })
    .sort((a, b) => b.gain - a.gain || CRITERIA[b.group].weight - CRITERIA[a.group].weight)
}

export const chooseNextGroup = (state: InterviewState): CriterionGroup | null => {
  const ranked = rankGroups(state)
  if (ranked.length === 0) return null

  const remaining = remainingQuestions(state)
  const forceStrong =
    needsStrongTopUp(state) ||
    (strongPreferenceRuleActive(state) &&
      remaining === 1 &&
      ((state.questionBudget ?? 0) >= 2 || allHardFiltersKnown(state)))

  if (forceStrong) {
    const strong = ranked.find((r) => CRITERIA[r.group].tier === 'strong')
    if (strong) return strong.group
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
