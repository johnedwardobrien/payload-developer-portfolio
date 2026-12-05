import { z } from 'zod'
import { CRITERIA, CRITERION_GROUPS, type CriterionGroup } from './criteria'
import { callStrict } from './model'
import {
  IMPORTANCE,
  STATUSES,
  groupValueSchemas,
  type CriteriaState,
  type CriterionAnswer,
  type InterviewState,
} from './types'

const updateSchema = <G extends CriterionGroup>(group: G) =>
  z.object({
    status: z.enum(STATUSES).describe('unknown = this message adds nothing for this group'),
    importance: z.enum(IMPORTANCE),
    evidence: z.string().describe('Short quote from this message, or empty'),
    values: groupValueSchemas[group],
  })

export const recordCriteriaSchema = z.object({
  updates: z.object(
    Object.fromEntries(CRITERION_GROUPS.map((g) => [g, updateSchema(g)])) as {
      [G in CriterionGroup]: ReturnType<typeof updateSchema<G>>
    },
  ),
  searchSummary: z
    .string()
    .describe('One or two sentences describing the ideal dog for this person, combining the previous summary with this message'),
})

export type CriteriaUpdates = z.infer<typeof recordCriteriaSchema>['updates']

const SYSTEM_PROMPT = `You parse one message from a person choosing a dog breed into structured breed criteria.

Rules:
- Record only what this message says or clearly implies. For groups the message does not touch, return status "unknown" with every value "unknown" or empty.
- "stated": the person said it directly, including a clear "no" ("no kids", "no allergies", "I don't mind barking"). A clear "no" or "no preference" is stated, not unknown.
- "implied": a reasonable inference that was not said outright ("I run marathons" implies high activity; "my flat" implies an apartment).
- importance: "high" when the person stresses it or it constrains the choice (allergies, a cat at home, thin walls), "low" when they say they don't mind, otherwise "normal".
- Only fill sizePreference, colours or breedGroups when the person expresses that preference.
- Answers to topics other than the question asked still count; record them in their own groups.

Groups:
${CRITERION_GROUPS.map((g) => `- ${g}: ${CRITERIA[g].description}`).join('\n')}`

export const extractCriteria = async (
  state: InterviewState,
  userMessage: string,
  lastAssistantMessage: string | null,
): Promise<z.infer<typeof recordCriteriaSchema>> => {
  const pending = state.pendingGroup ? `${state.pendingGroup} (${CRITERIA[state.pendingGroup].label})` : 'none, this is the opening answer'
  const user = `Question being answered (criterion group: ${pending}):
"""
${lastAssistantMessage ?? ''}
"""

Criteria known so far:
${JSON.stringify(state.criteria)}

Previous search summary: ${state.searchSummary || '(none)'}

Person's message:
"""
${userMessage}
"""`

  return callStrict(recordCriteriaSchema, 'record_criteria', SYSTEM_PROMPT, user, 2048)
}

const STATUS_RANK: Record<CriterionAnswer['status'], number> = { unknown: 0, implied: 1, stated: 2 }

const isKnown = (value: unknown): boolean =>
  Array.isArray(value) ? value.length > 0 : value !== 'unknown'

const mergeAnswer = <G extends CriterionGroup>(
  current: CriterionAnswer<G>,
  update: CriterionAnswer<G>,
): CriterionAnswer<G> => {
  if (update.status === 'unknown') return current

  // A newer answer replaces a value unless it is only implied and the current answer was stated.
  const canOverride = STATUS_RANK[update.status] >= STATUS_RANK[current.status]
  const values = { ...current.values } as Record<string, unknown>
  for (const [key, next] of Object.entries(update.values)) {
    if (isKnown(next) && (canOverride || !isKnown(values[key]))) values[key] = next
  }

  return {
    status: canOverride ? update.status : current.status,
    importance: update.importance,
    evidence: update.evidence || current.evidence,
    values: values as CriterionAnswer<G>['values'],
  }
}

/** Deterministic merge of one message's updates into the running criteria. */
export const mergeCriteria = (criteria: CriteriaState, updates: CriteriaUpdates): CriteriaState =>
  Object.fromEntries(
    CRITERION_GROUPS.map((g) => [g, mergeAnswer(criteria[g], updates[g] as CriterionAnswer)]),
  ) as CriteriaState
