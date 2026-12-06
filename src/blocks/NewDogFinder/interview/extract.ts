import { z } from 'zod'
import { CRITERIA, CRITERION_GROUPS, type CriterionGroup } from './criteria'
import { deriveStatus, isKnown } from './fields'
import { callStrict } from './model'
import {
  IMPORTANCE,
  MAX_CLARIFICATIONS,
  STATUSES,
  clarificationSchema,
  groupValueSchemas,
  type Clarification,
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
  updates: z
    .object(
      Object.fromEntries(CRITERION_GROUPS.map((g) => [g, updateSchema(g)])) as {
        [G in CriterionGroup]: ReturnType<typeof updateSchema<G>>
      },
    )
    .partial()
    .describe('Only the groups this message touches; omit the rest'),
  searchSummary: z
    .string()
    .describe('One or two sentences describing the ideal dog for this person, combining the previous summary with this message'),
  ambiguities: z
    .array(clarificationSchema)
    .describe('At most 2 vague phrases from this message worth a clarifying question; usually empty'),
})

export type CriteriaUpdates = z.infer<typeof recordCriteriaSchema>['updates']

const SYSTEM_PROMPT = `You parse one message from a person choosing a dog breed into structured breed criteria.

Rules:
- Record only what this message says or clearly implies. Include in updates only groups this message says or implies something about; omit the rest.
- "stated": use only when every value you fill in that group was said directly, including a clear "no" ("no kids", "no allergies", "I don't mind barking"). If any value you fill is an inference, use "implied" for the group.
- "implied": a reasonable inference that was not said outright ("I run marathons" implies high activity; "my flat" implies an apartment; "I'm single" implies no kids but says nothing about pets).
- Fill only the values the message covers; leave the rest "unknown". Do not guess pets from a mention of kids, or kids from a mention of pets.
- A clear "no other pets", "it's just me" or "just me and my partner" sets every unmentioned kid and pet value to "no".
- importance: "high" when the person stresses it or it constrains the choice (allergies, a cat at home, thin walls), "low" when they say they don't mind, otherwise "normal". You may return status "unknown" with importance "high" to flag a group as relevant without filling values.
- Saying they have little or no time for the dog ("no time to take care of it", "I'm very busy", "can't give it much attention") implies activity level very_low or low and careAndAlone groomingTolerance low, and sets careAndAlone importance to "high". Fill hoursAlone only if they say how long the dog would be alone. Record these as "implied"; do not flag them as ambiguous.
- "A big dog to protect the property" states sizePreference large or giant and implies softPrefs withStrangers guardian.
- Loneliness, wanting company or a constant companion is a careAndAlone signal: set its importance to "high", and fill hoursAlone only if they say how long the dog would be alone.
- Only fill sizePreference, colours, coatLength or breedGroups when the person expresses that preference. Never infer sizePreference from the home ("apartment" says nothing about the size they want).
- A stated coat length sets softPrefs coatLength to short, medium or long ("short-haired", "a long coat"). Do not infer coat length from grooming time or from a colour.
- Answers to topics other than the question asked still count; record them in their own groups.

Ambiguities:
- Flag a phrase only when its plausible readings would set that group's values differently. Record your best reading as "implied" and list the readings as options.
- Do not flag a phrase that only leaves a value unknown (e.g. "two kids" with no ages); a follow-up question already covers missing values.
- Do not flag anything this message clarifies in answer to a clarifying question.
- Typical cases:
  - trainability: "listens" or "obedient" could mean easy to teach new things (wantsEasyToTrain yes) or reliable recall, coming back when called (wantsEasyToTrain yes, household importance high for prey drive).
  - softPrefs: "guard dog" or "protective" could mean watchful and alerts you (withStrangers balanced) or protective of the home (withStrangers guardian).
  - barking: "doesn't bark too much" could mean near silent (tolerance low) or barks only to alert (tolerance medium).
  - activity: "active" or "big yard" could mean daily runs or hikes (high) or room to roam and play (moderate).
  - livingSpace: "small place" could mean an apartment or a house with no yard.
  - careAndAlone: "I work" could mean full days away (4_to_8) or a hybrid or home schedule (2_to_4); a bare "low maintenance" could mean little grooming or little time needed (never flag it when they say outright they have no time).
  - allergies: "a bit allergic" could mean allergy-friendly is required (hasAllergies yes) or a low-shedding coat is just preferred (wantsLowShedding yes).
  - household: flag animals that visit or roam the property versus pets that live in the home only when it is unclear which they mean.

Groups:
${CRITERION_GROUPS.map((g) => `- ${g}: ${CRITERIA[g].description}`).join('\n')}`

/** This turn's ambiguities, capped and dropped for groups that are now fully stated. */
export const nextClarifications = (criteria: CriteriaState, ambiguities: Clarification[]): Clarification[] =>
  ambiguities
    .filter((a) => criteria[a.group].status !== 'stated' && a.options.length >= 2)
    .slice(0, MAX_CLARIFICATIONS)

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

  return callStrict(recordCriteriaSchema, 'record_criteria', SYSTEM_PROMPT, user, 2048, { strict: false })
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
    CRITERION_GROUPS.map((g) => {
      const update = updates[g] as CriterionUpdate | undefined
      return [g, update ? mergeAnswer(g, criteria[g], update) : criteria[g]]
    }),
  ) as CriteriaState
