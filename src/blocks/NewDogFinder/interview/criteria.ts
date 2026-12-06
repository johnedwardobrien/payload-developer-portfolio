export const CRITERION_GROUPS = [
  'livingSpace',
  'allergies',
  'household',
  'activity',
  'barking',
  'trainability',
  'careAndAlone',
  'softPrefs',
] as const

export type CriterionGroup = (typeof CRITERION_GROUPS)[number]

export type Tier = 'hard' | 'strong' | 'soft'

export type CriterionDefinition = {
  label: string
  tier: Tier
  weight: number
  /** dog-api-etl columns the answer filters or scores on. */
  columns: string[]
  /** interview_criteria keys whose example prompts can be used for this group. */
  promptKeys: string[]
  /** What the group covers, for the extraction and question prompts. */
  description: string
}

export const CRITERIA: Record<CriterionGroup, CriterionDefinition> = {
  livingSpace: {
    label: 'Living space',
    tier: 'hard',
    weight: 25,
    columns: ['breeds.size_category', 'breed_enrichment.apartment_friendly', 'adaptability'],
    promptKeys: ['apartment_friendly', 'size_category', 'adaptability'],
    description:
      'Preferred dog size (toy, small, medium, large, giant), which matters most, plus home type (apartment, house with or without a yard, rural).',
  },
  allergies: {
    label: 'Allergies and shedding',
    tier: 'hard',
    weight: 15,
    columns: ['breeds.hypoallergenic', 'shedding_level'],
    promptKeys: ['hypoallergenic', 'shedding_level'],
    description: 'Whether anyone has dog allergies, and whether a low-shedding coat is wanted.',
  },
  household: {
    label: 'Household',
    tier: 'hard',
    weight: 20,
    columns: ['child_friendly', 'cat_friendly', 'dog_friendly', 'good_with_other_dogs_score', 'prey_drive_score'],
    promptKeys: ['child_friendly', 'cat_friendly', 'dog_friendly', 'prey_drive_score'],
    description: 'Who lives in the home: young or older kids, cats, other dogs, small pets.',
  },
  activity: {
    label: 'Activity level',
    tier: 'hard',
    weight: 20,
    columns: ['energy_level', 'breeds.daily_exercise_minutes_min', 'breeds.daily_exercise_minutes_max'],
    promptKeys: ['energy_level', 'daily_exercise_minutes'],
    description: 'How much daily exercise the household can give, from couch companion to working drive.',
  },
  barking: {
    label: 'Barking',
    tier: 'strong',
    weight: 7,
    columns: ['barking_score', 'vocalisation'],
    promptKeys: ['barking_score', 'vocalisation'],
    description: 'How much barking the user can tolerate (neighbours, thin walls, light sleepers).',
  },
  trainability: {
    label: 'Trainability and experience',
    tier: 'strong',
    weight: 8,
    columns: ['bidability_score', 'intelligence'],
    promptKeys: ['bidability_score', 'intelligence'],
    description: 'Whether this is a first-time owner and how easy to train the dog needs to be.',
  },
  careAndAlone: {
    label: 'Grooming and time alone',
    tier: 'strong',
    weight: 5,
    columns: ['grooming', 'social_needs'],
    promptKeys: ['grooming', 'social_needs'],
    description: 'Grooming effort the user accepts and how many hours the dog would be alone on a typical day.',
  },
  softPrefs: {
    label: 'Other preferences',
    tier: 'soft',
    weight: 5,
    columns: ['hair_length', 'breed_primary_colours.primary_colour_id', 'breeds.breed_group', 'breeds.life_span_max', 'affection_level', 'stranger_friendly'],
    promptKeys: ['hair_length', 'breed_group', 'life_span', 'affection_level', 'stranger_friendly'],
    description: 'Coat length (short, medium or long), breed type or group, long life span, cuddly versus independent, friendly versus guarding.',
  },
}

export const SIZE_CATEGORIES = ['toy', 'small', 'medium', 'large', 'giant'] as const
export const PRIMARY_COLOURS = ['black', 'white', 'brown', 'red', 'gold', 'cream', 'grey', 'blue', 'tan'] as const
export const BREED_GROUPS = ['herding', 'hound', 'mixed', 'non-sporting', 'sporting', 'terrier', 'toy', 'working'] as const

export const HOME_TYPES = ['unknown', 'apartment', 'house_no_yard', 'house_yard', 'rural'] as const
export const TRI_STATE = ['unknown', 'yes', 'no'] as const
export const LEVELS = ['unknown', 'low', 'medium', 'high'] as const
export const ACTIVITY_LEVELS = ['unknown', 'very_low', 'low', 'moderate', 'high', 'very_high'] as const
export const HOURS_ALONE = ['unknown', 'under_2', '2_to_4', '4_to_8', 'over_8'] as const
export const COAT_LENGTHS = ['unknown', 'short', 'medium', 'long'] as const
export const AFFECTION = ['unknown', 'independent', 'balanced', 'cuddly'] as const
export const WITH_STRANGERS = ['unknown', 'guardian', 'balanced', 'friendly'] as const

/**
 * Share of each group's coverage carried by each field; weights sum to 1 per group.
 * Weight-0 fields still filter and score breeds but don't count toward coverage.
 */
export const FIELD_WEIGHTS: Record<CriterionGroup, Record<string, number>> = {
  livingSpace: { homeType: 0.4, sizePreference: 0.6 },
  allergies: { hasAllergies: 1, wantsLowShedding: 0 },
  household: { youngKids: 0.2, olderKids: 0.2, cats: 0.2, otherDogs: 0.2, smallPets: 0.2 },
  activity: { level: 1 },
  barking: { tolerance: 1 },
  trainability: { firstTimeOwner: 0.6, wantsEasyToTrain: 0.4 },
  careAndAlone: { hoursAlone: 0.6, groomingTolerance: 0.4 },
  softPrefs: { coatLength: 0.4, colours: 0, breedGroups: 0.2, longLifeImportant: 0.2, affection: 0.1, withStrangers: 0.1 },
}

/** Fields one question can cover together; every other field is its own topic. */
export const SHARED_TOPICS: string[][] = [
  ['youngKids', 'olderKids'],
  ['cats', 'otherDogs', 'smallPets'],
]

export const topicOf = (field: string): string[] => SHARED_TOPICS.find((t) => t.includes(field)) ?? [field]

export type StoredPrompt = { criterionKey: string; position: number }

/** The interview_prompts row used as the reference question when a weighted field is missing. */
export const FIELD_PROMPTS: Record<string, StoredPrompt> = {
  homeType: { criterionKey: 'apartment_friendly', position: 1 },
  sizePreference: { criterionKey: 'size_category', position: 1 },
  hasAllergies: { criterionKey: 'hypoallergenic', position: 1 },
  youngKids: { criterionKey: 'child_friendly', position: 1 },
  olderKids: { criterionKey: 'child_friendly', position: 1 },
  cats: { criterionKey: 'cat_friendly', position: 1 },
  otherDogs: { criterionKey: 'dog_friendly', position: 1 },
  smallPets: { criterionKey: 'prey_drive_score', position: 1 },
  level: { criterionKey: 'energy_level', position: 1 },
  tolerance: { criterionKey: 'vocalisation', position: 1 },
  firstTimeOwner: { criterionKey: 'bidability_score', position: 1 },
  wantsEasyToTrain: { criterionKey: 'bidability_score', position: 2 },
  hoursAlone: { criterionKey: 'social_needs', position: 1 },
  groomingTolerance: { criterionKey: 'grooming', position: 1 },
  coatLength: { criterionKey: 'hair_length', position: 1 },
  colours: { criterionKey: 'primary_colour', position: 1 },
  breedGroups: { criterionKey: 'breed_group', position: 1 },
  longLifeImportant: { criterionKey: 'life_span', position: 1 },
  affection: { criterionKey: 'affection_level', position: 1 },
  withStrangers: { criterionKey: 'stranger_friendly', position: 1 },
}

export const FIELD_LABELS: Record<string, string> = {
  homeType: 'type of home and yard',
  sizePreference: 'preferred dog size',
  hasAllergies: 'dog allergies in the household',
  wantsLowShedding: 'wanting a low-shedding coat',
  youngKids: 'young children (under about 8)',
  olderKids: 'older children',
  cats: 'cats at home',
  otherDogs: 'other dogs at home',
  smallPets: 'small pets such as rabbits or birds',
  level: 'daily activity level',
  tolerance: 'tolerance for barking',
  firstTimeOwner: 'previous dog experience',
  wantsEasyToTrain: 'how easy to train the dog needs to be',
  hoursAlone: 'hours the dog would be alone on a typical day',
  groomingTolerance: 'grooming effort they accept',
  coatLength: 'coat length they want',
  colours: 'coat colour',
  breedGroups: 'breed type or group',
  longLifeImportant: 'whether a long life span matters',
  affection: 'cuddly versus independent',
  withStrangers: 'friendly with strangers versus watchful',
}
