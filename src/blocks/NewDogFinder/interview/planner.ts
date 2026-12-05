import { CRITERIA, CRITERION_GROUPS, type CriterionGroup } from './criteria'
import { groupCredit, hasStatedWeightedField } from './fields'
import type { Clarification, CriteriaState, CriterionAnswer, InterviewState } from './types'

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

/** A clarification is worth half the group's weight: one reading is already recorded as implied. */
const clarificationGain = (state: InterviewState, clarification: Clarification): number =>
  CRITERIA[clarification.group].weight * 0.5 * IMPORTANCE_MULTIPLIER[state.criteria[clarification.group].importance]

/** Unasked clarifications, highest gain first. */
const rankClarifications = (state: InterviewState): Clarification[] => {
  const asked = new Set(state.asked.map((a) => a.group))
  return state.pendingClarifications
    .filter((c) => !asked.has(c.group))
    .sort((a, b) => clarificationGain(state, b) - clarificationGain(state, a))
}

export const chooseNextGroup = (state: InterviewState): CriterionGroup | null => {
  const ranked = rankGroups(state)
  if (ranked.length === 0) return null

  const unknownHard = ranked.find(
    (r) => CRITERIA[r.group].tier === 'hard' && state.criteria[r.group].status === 'unknown',
  )
  if (unknownHard) return unknownHard.group

  const reserved = reservedGroups(state, ranked)
  const remaining = remainingQuestions(state)
  if (remaining <= reserved.length) {
    if (state.questionBudget === 1 && reserved.length === 2) return reserved[0]!
    return reserved[reserved.length - remaining]!
  }
  return ranked[0]!.group
}

const reservedGroups = (state: InterviewState, ranked: RankedGroup[]): CriterionGroup[] => {
  const bestStrong = ranked.find((r) => CRITERIA[r.group].tier === 'strong')?.group
  const reserved: CriterionGroup[] = []
  if (strongRuleActive(state) && bestStrong) reserved.push(bestStrong)
  if (softEligible(state)) reserved.push('softPrefs')
  return reserved
}

export type TurnAction =
  | { type: 'ask'; group: CriterionGroup }
  | { type: 'clarify'; group: CriterionGroup; phrase: string; options: string[] }
  | { type: 'recommend' }

/**
 * The next question: a clarification when it is for the group the slot goes to anyway, or when it
 * outranks a free (unreserved) pick. Unknown hard filters and reserved slots are never displaced.
 */
export const chooseNextAction = (state: InterviewState): TurnAction | null => {
  const clarifications = rankClarifications(state)
  const clarify = (c: Clarification): TurnAction => ({ type: 'clarify', group: c.group, phrase: c.phrase, options: c.options })

  const group = chooseNextGroup(state)
  if (!group) return clarifications[0] ? clarify(clarifications[0]) : null

  const sameGroup = clarifications.find((c) => c.group === group)
  if (sameGroup) return clarify(sameGroup)

  const ranked = rankGroups(state)
  const unknownHard = CRITERIA[group].tier === 'hard' && state.criteria[group].status === 'unknown'
  const isFreePick = !unknownHard && remainingQuestions(state) > reservedGroups(state, ranked).length
  const best = clarifications[0]
  const groupGain = ranked.find((r) => r.group === group)?.gain ?? 0
  if (isFreePick && best && clarificationGain(state, best) >= groupGain) return clarify(best)

  return { type: 'ask', group }
}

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
    const action = chooseNextAction(state)
    if (action && action.type !== 'recommend') {
      return {
        state: {
          ...state,
          asked: [...state.asked, { group: action.group, tier: CRITERIA[action.group].tier }],
          pendingGroup: action.group,
        },
        action,
      }
    }
  }

  return { state: { ...state, stage: 'complete', pendingGroup: null }, action: { type: 'recommend' } }
}
