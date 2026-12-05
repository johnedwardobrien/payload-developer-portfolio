import { CRITERIA, CRITERION_GROUPS, FIELD_WEIGHTS, topicOf, type CriterionGroup, type Tier } from './criteria'
import { groupCredit, hasStatedWeightedField, isKnown, missingFields } from './fields'
import { MAX_QUESTIONS, type CriteriaState, type CriterionAnswer, type InterviewState } from './types'

export { MAX_QUESTIONS }

const IMPORTANCE_MULTIPLIER: Record<CriterionAnswer['importance'], number> = { high: 1.5, normal: 1, low: 0.6 }

const groupsOf = (tier: Tier): CriterionGroup[] => CRITERION_GROUPS.filter((g) => CRITERIA[g].tier === tier)

const round2 = (n: number): number => Math.round(n * 100) / 100

/** Weighted partial-credit coverage, 0-100, rounded to two decimal places. Group weights sum past 100, so it is capped. */
export const computeCoverage = (criteria: CriteriaState): number =>
  Math.min(100, round2(CRITERION_GROUPS.reduce((sum, g) => sum + CRITERIA[g].weight * groupCredit(g, criteria[g]), 0)))

/** One question's worth of missing fields in a group. */
export type Topic = { group: CriterionGroup; tier: Tier; fields: string[]; gain: number }

const askedKeys = (state: InterviewState): Set<string> =>
  new Set(state.asked.flatMap((a) => a.fields.map((f) => `${a.group}.${f}`)))

/** Unasked topics with a missing weighted field in the tier: unknown values before implied ones, then highest gain. */
export const openTopics = (state: InterviewState, tier: Tier): Topic[] => {
  const asked = askedKeys(state)
  const topics: (Topic & { unknown: boolean })[] = []
  for (const group of groupsOf(tier)) {
    const answer = state.criteria[group]
    const values = answer.values as Record<string, unknown>
    const missing = missingFields(group, answer).filter((f) => !asked.has(`${group}.${f}`))
    const covered = new Set<string>()
    for (const field of missing) {
      if (covered.has(field)) continue
      const fields = topicOf(field).filter((f) => missing.includes(f))
      fields.forEach((f) => covered.add(f))
      const weights = FIELD_WEIGHTS[group]
      const credit = fields.reduce((s, f) => s + (weights[f] ?? 0) * (isKnown(values[f]) ? 0.5 : 1), 0)
      topics.push({
        group,
        tier,
        fields,
        gain: round2(CRITERIA[group].weight * credit * IMPORTANCE_MULTIPLIER[answer.importance]),
        unknown: fields.some((f) => !isKnown(values[f])),
      })
    }
  }
  return topics
    .sort((a, b) => Number(b.unknown) - Number(a.unknown) || b.gain - a.gain)
    .map(({ unknown: _unknown, ...topic }) => topic)
}

const hardMet = (state: InterviewState): boolean => groupsOf('hard').every((g) => state.criteria[g].status === 'stated')
const strongMet = (state: InterviewState): boolean =>
  groupsOf('strong').some((g) => hasStatedWeightedField(g, state.criteria[g]))
const softMet = (state: InterviewState): boolean => hasStatedWeightedField('softPrefs', state.criteria.softPrefs)

/** Every hard field stated, plus at least one stated strong and one stated soft preference. */
export const canSkipQuestions = (state: InterviewState): boolean => hardMet(state) && strongMet(state) && softMet(state)

/** The best strong and soft topics while those goals are unmet and not yet asked about. */
const reservedTopics = (state: InterviewState): Topic[] =>
  (['strong', 'soft'] as const).flatMap((tier) => {
    const met = tier === 'strong' ? strongMet(state) : softMet(state)
    if (met || state.asked.some((a) => a.tier === tier)) return []
    return openTopics(state, tier).slice(0, 1)
  })

/** Questions still needed to meet every goal, capped by the questions left. */
export const remainingQuestions = (state: InterviewState): number => {
  if (state.stage === 'complete') return 0
  const needed = openTopics(state, 'hard').length + reservedTopics(state).length
  return Math.max(0, Math.min(needed, MAX_QUESTIONS - state.asked.length))
}

/** Hard gaps first, but the strong and soft slots are always kept free before the cap. */
export const chooseNextTopic = (state: InterviewState): Topic | null => {
  const slots = MAX_QUESTIONS - state.asked.length
  if (slots <= 0) return null
  const hard = openTopics(state, 'hard')
  const reserved = reservedTopics(state)
  if (hard.length > 0 && slots > reserved.length) return hard[0]!
  return reserved[0] ?? hard[0] ?? null
}

export type TurnAction =
  | { type: 'ask'; group: CriterionGroup; fields: string[] }
  | { type: 'clarify'; group: CriterionGroup; fields: string[]; phrase: string; options: string[] }
  | { type: 'recommend' }

/** The next question, as a clarification when one is pending for the chosen group. */
export const chooseNextAction = (state: InterviewState): TurnAction | null => {
  const topic = chooseNextTopic(state)
  if (!topic) return null
  const clarification = state.pendingClarifications.find((c) => c.group === topic.group)
  if (clarification) {
    return { type: 'clarify', group: topic.group, fields: topic.fields, phrase: clarification.phrase, options: clarification.options }
  }
  return { type: 'ask', group: topic.group, fields: topic.fields }
}

/** Advances the interview after the latest answer has been merged; it ends once every goal is met or the cap is hit. */
export const planTurn = (input: InterviewState): { state: InterviewState; action: TurnAction } => {
  const state: InterviewState = { ...input, coverage: computeCoverage(input.criteria) }

  if (state.stage !== 'complete') {
    const action = chooseNextAction(state)
    if (action && action.type !== 'recommend') {
      return {
        state: {
          ...state,
          stage: 'questioning',
          asked: [...state.asked, { group: action.group, tier: CRITERIA[action.group].tier, fields: action.fields }],
          pendingGroup: action.group,
        },
        action,
      }
    }
  }

  return { state: { ...state, stage: 'complete', pendingGroup: null }, action: { type: 'recommend' } }
}
