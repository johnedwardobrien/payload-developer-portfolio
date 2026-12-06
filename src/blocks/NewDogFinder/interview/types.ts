import { z } from 'zod'
import {
  ACTIVITY_LEVELS,
  AFFECTION,
  BREED_GROUPS,
  COAT_LENGTHS,
  CRITERION_GROUPS,
  HOME_TYPES,
  HOURS_ALONE,
  LEVELS,
  PRIMARY_COLOURS,
  SIZE_CATEGORIES,
  TRI_STATE,
  WITH_STRANGERS,
  type CriterionGroup,
} from './criteria'

// Strict tool use limits union types, so "not known" is an 'unknown' enum value rather than null.

export const STATUSES = ['unknown', 'implied', 'stated'] as const
export const IMPORTANCE = ['low', 'normal', 'high'] as const

export const groupValueSchemas = {
  livingSpace: z.object({
    homeType: z.enum(HOME_TYPES),
    sizePreference: z.array(z.enum(SIZE_CATEGORIES)).describe('Sizes the user wants; empty if no preference stated'),
  }),
  allergies: z.object({
    hasAllergies: z.enum(TRI_STATE),
    wantsLowShedding: z.enum(TRI_STATE),
  }),
  household: z.object({
    youngKids: z.enum(TRI_STATE).describe('Children under about 8'),
    olderKids: z.enum(TRI_STATE),
    cats: z.enum(TRI_STATE),
    otherDogs: z.enum(TRI_STATE),
    smallPets: z.enum(TRI_STATE).describe('Rabbits, guinea pigs, birds and similar'),
  }),
  activity: z.object({
    level: z.enum(ACTIVITY_LEVELS),
  }),
  barking: z.object({
    tolerance: z.enum(LEVELS).describe('How much barking the user can tolerate'),
  }),
  trainability: z.object({
    firstTimeOwner: z.enum(TRI_STATE),
    wantsEasyToTrain: z.enum(TRI_STATE),
  }),
  careAndAlone: z.object({
    groomingTolerance: z.enum(LEVELS),
    hoursAlone: z.enum(HOURS_ALONE),
  }),
  softPrefs: z.object({
    coatLength: z.enum(COAT_LENGTHS),
    colours: z.array(z.enum(PRIMARY_COLOURS)),
    breedGroups: z.array(z.enum(BREED_GROUPS)),
    longLifeImportant: z.enum(TRI_STATE),
    affection: z.enum(AFFECTION),
    withStrangers: z.enum(WITH_STRANGERS),
  }),
} satisfies Record<CriterionGroup, z.ZodObject>

export type GroupValues = { [G in CriterionGroup]: z.infer<(typeof groupValueSchemas)[G]> }

const answerSchema = <G extends CriterionGroup>(group: G) =>
  z.object({
    status: z.enum(STATUSES),
    importance: z.enum(IMPORTANCE),
    evidence: z.string(),
    values: groupValueSchemas[group],
    statedFields: z.array(z.string()).max(10),
  })

export type CriterionAnswer<G extends CriterionGroup = CriterionGroup> = {
  /** Derived from field values and statedFields: stated only when every weighted field was said directly. */
  status: (typeof STATUSES)[number]
  importance: (typeof IMPORTANCE)[number]
  evidence: string
  values: GroupValues[G]
  statedFields: string[]
}

export type CriteriaState = { [G in CriterionGroup]: CriterionAnswer<G> }

const criteriaStateSchema = z.object(
  Object.fromEntries(CRITERION_GROUPS.map((g) => [g, answerSchema(g)])) as {
    [G in CriterionGroup]: ReturnType<typeof answerSchema<G>>
  },
)

const tierSchema = z.enum(['hard', 'strong', 'soft'])

export const MAX_CLARIFICATIONS = 2
export const MAX_QUESTIONS = 10

export const clarificationSchema = z.object({
  group: z.enum(CRITERION_GROUPS),
  phrase: z.string().describe('The vague words, quoted from the message'),
  options: z.array(z.string()).describe('2 or 3 short interpretations that would set the fields differently'),
})

/** A vague phrase in an answer whose readings would fill the group's fields differently. */
export type Clarification = z.infer<typeof clarificationSchema>

export const interviewStateSchema = z.object({
  version: z.literal(2),
  stage: z.enum(['opening', 'questioning', 'complete']),
  criteria: criteriaStateSchema,
  coverage: z.number().min(0).max(100),
  asked: z
    .array(z.object({ group: z.enum(CRITERION_GROUPS), tier: tierSchema, fields: z.array(z.string()).max(10).default([]) }))
    .max(MAX_QUESTIONS),
  pendingGroup: z.enum(CRITERION_GROUPS).nullable(),
  pendingClarifications: z.array(clarificationSchema).max(MAX_CLARIFICATIONS).default([]),
  searchSummary: z.string().max(1000),
  recommendations: z
    .array(z.object({ breedId: z.string(), name: z.string() }))
    .max(3)
    .nullable(),
})

export type InterviewState = z.infer<typeof interviewStateSchema>

/** Breeds in the database, and how many pass every hard filter from the answers so far. */
export type MatchProgress = { totalBreeds: number; matchingBreeds: number }

export type BreedImage = { url: string; width: number | null; height: number | null }

export type BreedRecommendation = {
  breedId: string
  name: string
  reason: string
  matchPercent: number
  sizeCategory: string | null
  breedGroup: string | null
  temperament: string[]
  images: BreedImage[]
  /** A smaller, apartment-friendly option shown under the top three. */
  isAlternative?: boolean
}

export const emptyValues: GroupValues = {
  livingSpace: { homeType: 'unknown', sizePreference: [] },
  allergies: { hasAllergies: 'unknown', wantsLowShedding: 'unknown' },
  household: { youngKids: 'unknown', olderKids: 'unknown', cats: 'unknown', otherDogs: 'unknown', smallPets: 'unknown' },
  activity: { level: 'unknown' },
  barking: { tolerance: 'unknown' },
  trainability: { firstTimeOwner: 'unknown', wantsEasyToTrain: 'unknown' },
  careAndAlone: { groomingTolerance: 'unknown', hoursAlone: 'unknown' },
  softPrefs: { coatLength: 'unknown', colours: [], breedGroups: [], longLifeImportant: 'unknown', affection: 'unknown', withStrangers: 'unknown' },
}

export const createInitialState = (): InterviewState => ({
  version: 2,
  stage: 'opening',
  criteria: Object.fromEntries(
    CRITERION_GROUPS.map((g) => [
      g,
      {
        status: 'unknown',
        importance: 'normal',
        evidence: '',
        values: structuredClone(emptyValues[g]),
        statedFields: [] as string[],
      },
    ]),
  ) as CriteriaState,
  coverage: 0,
  asked: [],
  pendingGroup: null,
  pendingClarifications: [],
  searchSummary: '',
  recommendations: null,
})

/** Interviews saved before coat length existed still load, with that answer unknown. */
const withCoatLength = (value: unknown): unknown => {
  if (typeof value !== 'object' || value === null) return value
  const state = value as { criteria?: { softPrefs?: { values?: Record<string, unknown> } } }
  const soft = state.criteria?.softPrefs
  if (!soft?.values || 'coatLength' in soft.values) return value
  return {
    ...state,
    criteria: {
      ...state.criteria,
      softPrefs: { ...soft, values: { ...soft.values, coatLength: 'unknown' } },
    },
  }
}

/** Parses untrusted client state; anything invalid starts a fresh interview. */
export const parseInterviewState = (value: unknown): InterviewState => {
  const result = interviewStateSchema.safeParse(withCoatLength(value))
  return result.success ? (result.data as InterviewState) : createInitialState()
}
