import { z } from 'zod'
import { CRITERIA, CRITERION_GROUPS, type CriterionGroup } from './criteria'
import { deriveStatus, isKnown } from './fields'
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
- "stated": use only when every value you fill in that group was said directly, including a clear "no" ("no kids", "no allergies", "I don't mind barking"). If any value you fill is an inference, use "implied" for the group.
- "implied": a reasonable inference that was not said outright ("I run marathons" implies high activity; "my flat" implies an apartment; "I'm single" implies no kids but says nothing about pets).
- Fill only the values the message covers; leave the rest "unknown". Do not guess pets from a mention of kids, or kids from a mention of pets.
- A clear "no other pets", "it's just me" or "just me and my partner" sets every unmentioned kid and pet value to "no".
- importance: "high" when the person stresses it or it constrains the choice (allergies, a cat at home, thin walls), "low" when they say they don't mind, otherwise "normal". You may return status "unknown" with importance "high" to flag a group as relevant without filling values.
- Loneliness, wanting company or a constant companion is a careAndAlone signal: set its importance to "high", and fill hoursAlone only if they say how long the dog would be alone.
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

type CriterionUpdate = Omit<CriterionAnswer, 'statedFields'>

const mergeAnswer = (group: CriterionGroup, current: CriterionAnswer, update: CriterionUpdate): CriterionAnswer => {
  if (update.status === 'unknown') {
    // No new values, but a relevance hint (e.g. "lonely" for time alone) can still raise importance.
    return update.importance === 'high' ? { ...current, importance: 'high' } : current
  }

  const values = { ...current.values } as Record<string, unknown>
  const stated = new Set(current.statedFields)
  for (const [field, next] of Object.entries(update.values)) {
    if (!isKnown(next)) continue
    if (update.status === 'stated') {
      values[field] = next
      stated.add(field)
    } else if (!stated.has(field)) {
      values[field] = next
    }
  }

  const merged: CriterionAnswer = {
    status: current.status,
    importance: update.importance,
    evidence: update.evidence || current.evidence,
    values: values as CriterionAnswer['values'],
    statedFields: [...stated],
  }
  return { ...merged, status: deriveStatus(group, merged) }
}

/** Deterministic merge of one message's updates into the running criteria. */
export const mergeCriteria = (criteria: CriteriaState, updates: CriteriaUpdates): CriteriaState =>
  Object.fromEntries(
    CRITERION_GROUPS.map((g) => [g, mergeAnswer(g, criteria[g], updates[g] as CriterionUpdate)]),
  ) as CriteriaState
