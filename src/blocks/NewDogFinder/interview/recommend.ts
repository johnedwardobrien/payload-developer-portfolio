import { z } from 'zod'
import { dogQuery } from '@/utilities/dogDb'
import { embedQuery, toVectorLiteral } from '@/utilities/voyage'
import { CRITERIA, SIZE_CATEGORIES, type CriterionGroup } from './criteria'
import { callStrict } from './model'
import type { BreedImage, BreedRecommendation, CriteriaState, InterviewState, MatchProgress } from './types'

export type BreedCandidate = {
  id: string
  name: string
  size_category: string | null
  hypoallergenic: boolean | null
  breed_group: string | null
  life_span_max: number | null
  temperament: string[]
  apartment_friendly: boolean | null
  scores: Record<string, number>
  colours: string[]
  distance: number | null
}

export type RankedBreed = BreedCandidate & { match: number; total: number }

const CANDIDATES_SQL = `
SELECT b.id, b.name, b.size_category, b.hypoallergenic, b.breed_group, b.life_span_max, b.temperament,
       e.apartment_friendly,
       COALESCE((SELECT jsonb_object_agg(s.scale_key, s.value) FROM breed_scores s WHERE s.breed_id = b.id), '{}'::jsonb) AS scores,
       COALESCE((SELECT array_agg(c.primary_colour_id) FROM breed_primary_colours c WHERE c.breed_id = b.id), '{}') AS colours,
       CASE WHEN $1::vector IS NULL OR bs.embedding IS NULL THEN NULL ELSE bs.embedding <=> $1::vector END AS distance
FROM breeds b
LEFT JOIN breed_enrichment e ON e.breed_id = b.id
LEFT JOIN breed_search bs ON bs.breed_id = b.id`

const IMPORTANCE_MULTIPLIER = { high: 1.5, normal: 1, low: 0.6 } as const
const SIMILARITY_WEIGHT = 0.1

const barking = (b: BreedCandidate): number | undefined => b.scores.barking_score ?? b.scores.vocalisation

type HardFilter = { key: string; weight: number; passes: (b: BreedCandidate) => boolean }

/** Hard filters for clear signals only, each carrying the weight used to decide relaxation order. */
export const buildFilters = (c: CriteriaState): HardFilter[] => {
  const filters: HardFilter[] = []
  const { livingSpace, allergies, household, softPrefs } = c

  if (livingSpace.values.homeType === 'apartment' && livingSpace.values.sizePreference.length === 0) {
    filters.push({
      key: 'apartment',
      weight: CRITERIA.livingSpace.weight,
      passes: (b) => b.apartment_friendly !== false && b.size_category !== 'giant',
    })
  }
  if (livingSpace.values.sizePreference.length > 0) {
    const sizes = new Set<string>(livingSpace.values.sizePreference)
    filters.push({ key: 'size', weight: 30, passes: (b) => b.size_category === null || sizes.has(b.size_category) })
  }
  if (allergies.values.hasAllergies === 'yes' || allergies.values.wantsLowShedding === 'yes') {
    filters.push({
      key: 'allergies',
      weight: CRITERIA.allergies.weight,
      passes: (b) => b.hypoallergenic === true || (b.scores.shedding_level ?? 5) <= 2,
    })
  }
  if (household.values.youngKids === 'yes') {
    filters.push({ key: 'youngKids', weight: CRITERIA.household.weight, passes: (b) => (b.scores.child_friendly ?? 5) >= 4 })
  }
  if (household.values.cats === 'yes') {
    filters.push({
      key: 'cats',
      weight: CRITERIA.household.weight,
      passes: (b) => (b.scores.cat_friendly ?? 5) >= 3 && b.scores.prey_drive_score !== 5,
    })
  }
  if (household.values.smallPets === 'yes') {
    filters.push({ key: 'smallPets', weight: 10, passes: (b) => (b.scores.prey_drive_score ?? 1) <= 3 })
  }
  if (softPrefs.values.colours.length > 0) {
    const colours = new Set<string>(softPrefs.values.colours)
    filters.push({ key: 'colour', weight: 2, passes: (b) => b.colours.length === 0 || b.colours.some((x) => colours.has(x)) })
  }
  if (softPrefs.values.breedGroups.length > 0) {
    const groups = new Set<string>(softPrefs.values.breedGroups)
    filters.push({
      key: 'breedGroup',
      weight: 1,
      passes: (b) => b.breed_group === null || groups.has(b.breed_group.toLowerCase()),
    })
  }
  return filters
}

type Target = { group: CriterionGroup; value: (b: BreedCandidate) => number | undefined; target: number; weight: number }

const ACTIVITY_TARGET = { very_low: 1, low: 2, moderate: 3, high: 4, very_high: 5 } as const
const COAT_LENGTH_TARGET = { short: 2, medium: 3, long: 4 } as const

/** Preferred 1-5 values per scale, from what the person told us. */
export const buildTargets = (c: CriteriaState): Target[] => {
  const t: Target[] = []
  const scale = (key: string) => (b: BreedCandidate) => b.scores[key]

  const level = c.activity.values.level
  if (level !== 'unknown') t.push({ group: 'activity', value: scale('energy_level'), target: ACTIVITY_TARGET[level], weight: 20 })

  if (c.livingSpace.values.homeType === 'apartment' || c.livingSpace.values.homeType === 'house_no_yard') {
    t.push({ group: 'livingSpace', value: scale('adaptability'), target: 5, weight: 10 })
  }
  const preferredSizes = c.livingSpace.values.sizePreference.map((s) => SIZE_CATEGORIES.indexOf(s))
  if (preferredSizes.length > 0) {
    t.push({
      group: 'livingSpace',
      value: (b) => {
        const i = SIZE_CATEGORIES.indexOf(b.size_category as (typeof SIZE_CATEGORIES)[number])
        return i < 0 ? undefined : 5 - Math.min(...preferredSizes.map((p) => Math.abs(p - i)))
      },
      target: 5,
      weight: 12,
    })
  }
  if (c.allergies.values.hasAllergies === 'yes' || c.allergies.values.wantsLowShedding === 'yes') {
    t.push({ group: 'allergies', value: scale('shedding_level'), target: 1, weight: 15 })
  }

  const h = c.household.values
  if (h.youngKids === 'yes' || h.olderKids === 'yes') {
    t.push({ group: 'household', value: scale('child_friendly'), target: 5, weight: h.youngKids === 'yes' ? 10 : 5 })
  }
  if (h.cats === 'yes') {
    t.push({ group: 'household', value: scale('cat_friendly'), target: 5, weight: 8 })
    t.push({ group: 'household', value: scale('prey_drive_score'), target: 1, weight: 4 })
  }
  if (h.smallPets === 'yes') t.push({ group: 'household', value: scale('prey_drive_score'), target: 1, weight: 6 })
  if (h.otherDogs === 'yes') {
    t.push({
      group: 'household',
      value: (b) => b.scores.good_with_other_dogs_score ?? b.scores.dog_friendly,
      target: 5,
      weight: 6,
    })
  }

  const tolerance = c.barking.values.tolerance
  if (tolerance === 'low') t.push({ group: 'barking', value: barking, target: 1, weight: 7 })
  if (tolerance === 'medium') t.push({ group: 'barking', value: barking, target: 3, weight: 4 })

  const tr = c.trainability.values
  if (tr.firstTimeOwner === 'yes' || tr.wantsEasyToTrain === 'yes') {
    t.push({ group: 'trainability', value: scale('bidability_score'), target: 5, weight: 6 })
    t.push({ group: 'trainability', value: scale('intelligence'), target: 4, weight: 2 })
  }

  const care = c.careAndAlone.values
  if (care.groomingTolerance === 'low') t.push({ group: 'careAndAlone', value: scale('grooming'), target: 1, weight: 3 })
  if (care.groomingTolerance === 'medium') t.push({ group: 'careAndAlone', value: scale('grooming'), target: 3, weight: 2 })
  if (care.hoursAlone === '4_to_8') t.push({ group: 'careAndAlone', value: scale('social_needs'), target: 2, weight: 3 })
  if (care.hoursAlone === 'over_8') t.push({ group: 'careAndAlone', value: scale('social_needs'), target: 1, weight: 3 })

  const soft = c.softPrefs.values
  if (soft.coatLength !== 'unknown') {
    t.push({ group: 'softPrefs', value: scale('hair_length'), target: COAT_LENGTH_TARGET[soft.coatLength], weight: 2 })
  }
  if (soft.affection === 'independent') t.push({ group: 'softPrefs', value: scale('affection_level'), target: 2, weight: 1 })
  if (soft.affection === 'cuddly') t.push({ group: 'softPrefs', value: scale('affection_level'), target: 5, weight: 1 })
  if (soft.withStrangers === 'guardian') t.push({ group: 'softPrefs', value: scale('stranger_friendly'), target: 2, weight: 1 })
  if (soft.withStrangers === 'friendly') t.push({ group: 'softPrefs', value: scale('stranger_friendly'), target: 5, weight: 1 })
  if (soft.longLifeImportant === 'yes') {
    t.push({
      group: 'softPrefs',
      value: (b) => (b.life_span_max === null ? undefined : Math.min(5, Math.max(1, b.life_span_max - 9))),
      target: 5,
      weight: 1,
    })
  }

  return t.map((x) => ({ ...x, weight: x.weight * IMPORTANCE_MULTIPLIER[c[x.group].importance] }))
}

/** 0-1 closeness to the targets; a missing breed value scores halfway. */
export const matchScore = (breed: BreedCandidate, targets: Target[]): number => {
  const totalWeight = targets.reduce((s, t) => s + t.weight, 0)
  if (totalWeight === 0) return 0.5
  const earned = targets.reduce((s, t) => {
    const value = t.value(breed)
    return s + t.weight * (value === undefined ? 0.5 : 1 - Math.abs(t.target - value) / 4)
  }, 0)
  return earned / totalWeight
}

/** Applies hard filters, relaxing the lowest-weight ones until at least `min` breeds pass. */
export const applyFilters = (candidates: BreedCandidate[], criteria: CriteriaState, min: number): BreedCandidate[] => {
  let active = buildFilters(criteria).sort((a, b) => b.weight - a.weight)
  let pool = candidates.filter((b) => active.every((f) => f.passes(b)))
  while (pool.length < min && active.length > 0) {
    active = active.slice(0, -1)
    pool = candidates.filter((b) => active.every((f) => f.passes(b)))
  }
  return pool
}

/** Filters with relaxation, then ranks by closeness to targets plus a little search similarity. */
export const rankBreeds = (candidates: BreedCandidate[], criteria: CriteriaState, count = 3): RankedBreed[] => {
  const pool = applyFilters(candidates, criteria, count)
  const targets = buildTargets(criteria)
  return pool
    .map((b) => {
      const match = matchScore(b, targets)
      const similarity = b.distance === null ? 0 : Math.max(0, Math.min(1, 1 - b.distance))
      return { ...b, match, total: match * (1 - SIMILARITY_WEIGHT) + similarity * SIMILARITY_WEIGHT }
    })
    .sort((a, b) => b.total - a.total || a.name.localeCompare(b.name))
    .slice(0, count)
}

/**
 * A smaller apartment-friendly breed to show beside the top three, only when someone in an apartment
 * wants a large or giant dog and a top pick isn't apartment friendly.
 */
export const alsoConsider = (
  candidates: BreedCandidate[],
  criteria: CriteriaState,
  top: RankedBreed[],
): RankedBreed | null => {
  const values = criteria.livingSpace.values
  if (values.homeType !== 'apartment' || !top.some((b) => b.apartment_friendly === false)) return null
  const smallest = Math.min(...values.sizePreference.map((s) => SIZE_CATEGORIES.indexOf(s)))
  if (!Number.isFinite(smallest) || smallest < SIZE_CATEGORIES.indexOf('large')) return null

  const smaller = SIZE_CATEGORIES[smallest - 1]!
  const pool = candidates.filter((b) => b.apartment_friendly === true && !top.some((t) => t.id === b.id))
  const swapped: CriteriaState = {
    ...criteria,
    livingSpace: { ...criteria.livingSpace, values: { ...values, sizePreference: [smaller] } },
  }
  return rankBreeds(pool, swapped, 1).find((b) => b.size_category === smaller) ?? null
}

/** Size of the pool recommendations are drawn from, using the same relaxation as ranking. */
export const countPassing = (candidates: BreedCandidate[], criteria: CriteriaState, min = 3): MatchProgress => ({
  totalBreeds: candidates.length,
  matchingBreeds: applyFilters(candidates, criteria, min).length,
})

const CANDIDATE_CACHE_MS = 5 * 60 * 1000
let candidateCache: { rows: BreedCandidate[]; loadedAt: number } | null = null

const loadUnrankedCandidates = async (): Promise<BreedCandidate[]> => {
  if (candidateCache && Date.now() - candidateCache.loadedAt < CANDIDATE_CACHE_MS) return candidateCache.rows
  const rows = await dogQuery<BreedCandidate>(CANDIDATES_SQL, [null])
  candidateCache = { rows: rows.map((r) => ({ ...r, distance: null })), loadedAt: Date.now() }
  return candidateCache.rows
}

export const countMatches = async (criteria: CriteriaState): Promise<MatchProgress> =>
  countPassing(await loadUnrankedCandidates(), criteria)

const IMAGES_SQL = `
SELECT breed_id, url, width, height FROM breed_images
WHERE breed_id = ANY($1)
ORDER BY breed_id, position`

const loadImages = async (breedIds: string[]): Promise<Map<string, BreedImage[]>> => {
  const rows = await dogQuery<BreedImage & { breed_id: string }>(IMAGES_SQL, [breedIds])
  const byBreed = new Map<string, BreedImage[]>()
  for (const { breed_id, url, width, height } of rows) {
    byBreed.set(breed_id, [...(byBreed.get(breed_id) ?? []), { url, width, height }])
  }
  return byBreed
}

const loadCandidates = async (searchSummary: string): Promise<BreedCandidate[]> => {
  let vector: string | null = null
  if (searchSummary) {
    try {
      vector = toVectorLiteral(await embedQuery(searchSummary))
    } catch (error) {
      console.error('NewDogFinder: query embedding failed, ranking without similarity', error)
    }
  }
  const rows = await dogQuery<BreedCandidate>(CANDIDATES_SQL, [vector])
  return rows.map((r) => ({ ...r, distance: r.distance === null ? null : Number(r.distance) }))
}

const describeBreed = (b: RankedBreed): string => {
  const scores = Object.entries(b.scores)
    .map(([k, v]) => `${k} ${v}/5`)
    .join(', ')
  return `id=${b.id}; ${b.name}; size ${b.size_category ?? 'unknown'}; group ${b.breed_group ?? 'unknown'}; hypoallergenic ${b.hypoallergenic ?? 'unknown'}; apartment friendly ${b.apartment_friendly ?? 'unknown'}; temperament ${b.temperament.join(', ') || 'unknown'}; scores: ${scores}`
}

const SYSTEM_PROMPT = `You are NewDogFinder. The three breeds below were already chosen and ranked by a matching engine; do not reorder, replace or add breeds.
Write:
- intro: one or two sentences summarising what the person is looking for, in a warm, friendly tone.
- picks: one entry per breed, with a reason of one or two sentences tied to what the person said. Mention a trade-off if a breed misses something they asked for.
- The size the person asked for comes first. If a top pick doesn't suit their home (for example a large dog in an apartment), keep it as a top pick and mention the trade-off honestly.
- If an "Also consider" breed is listed, add a picks entry for it too, framed as an optional smaller option for their home (e.g. "If apartment life with a big dog feels like a stretch, ...").
Be warm and concise. Do not mention scores, numbers out of 5, or the matching engine.`

const CONGRATS_OPENERS = [
  'Pawsome news, I found your matches!',
  'Great news, your future best friend might be in here!',
  'Tails are wagging, your matches are ready!',
  'Hooray, I sniffed out some wonderful matches for you!',
  'Good news, some very good dogs are waiting to meet you!',
]

export type Recommendation = {
  message: string
  picks: { breedId: string; name: string }[]
  recommendations: BreedRecommendation[]
}

export const recommendBreeds = async (state: InterviewState): Promise<Recommendation> => {
  const candidates = await loadCandidates(state.searchSummary)
  const ranked = rankBreeds(candidates, state.criteria)
  const alternative = alsoConsider(candidates, state.criteria, ranked)
  if (ranked.length === 0) {
    return {
      message: "I couldn't find any breeds in my data that fit. Could you tell me a bit more?",
      picks: [],
      recommendations: [],
    }
  }

  const shown = alternative ? [...ranked, alternative] : ranked
  const ids = shown.map((b) => b.id) as [string, ...string[]]
  const schema = z.object({
    intro: z.string(),
    picks: z.array(z.object({ breedId: z.enum(ids), reason: z.string() })),
  })
  const user = `What the person is looking for: ${state.searchSummary || '(no summary)'}
Their criteria: ${JSON.stringify(state.criteria)}

Ranked breeds:
${ranked.map((b, i) => `${i + 1}. ${describeBreed(b)}`).join('\n')}${
    alternative ? `\n\nAlso consider (smaller, apartment friendly):\n${describeBreed(alternative)}` : ''
  }`

  const [written, images] = await Promise.all([
    callStrict(schema, 'write_recommendations', SYSTEM_PROMPT, user, 800),
    loadImages(ids),
  ])
  const reasons = new Map(written.picks.map((p) => [p.breedId, p.reason.trim()]))

  return {
    message: [
      CONGRATS_OPENERS[Math.floor(Math.random() * CONGRATS_OPENERS.length)],
      written.intro.trim(),
      'Your top three matches are in your Live Match Profile. Tell me if anything has changed and I can adjust them.',
    ].join('\n\n'),
    picks: ranked.map((b) => ({ breedId: b.id, name: b.name })),
    recommendations: shown.map((b) => ({
      ...(b === alternative ? { isAlternative: true } : {}),
      breedId: b.id,
      name: b.name,
      reason: reasons.get(b.id) ?? 'A strong overall match for what you described.',
      matchPercent: Math.round(b.match * 100),
      sizeCategory: b.size_category,
      breedGroup: b.breed_group,
      temperament: b.temperament,
      images: images.get(b.id) ?? [],
    })),
  }
}
