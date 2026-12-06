import { describe, expect, it } from 'vitest'
import { SHARED_TOPICS, type CriterionGroup } from '@/blocks/NewDogFinder/interview/criteria'
import { mergeCriteria, nextClarifications, type CriteriaUpdates } from '@/blocks/NewDogFinder/interview/extract'
import { groupCredit } from '@/blocks/NewDogFinder/interview/fields'
import {
  MAX_QUESTIONS,
  canSkipQuestions,
  computeCoverage,
  openTopics,
  planTurn,
  remainingQuestions,
  type TurnAction,
} from '@/blocks/NewDogFinder/interview/planner'
import { alsoConsider, buildTargets, countPassing, rankBreeds, type BreedCandidate } from '@/blocks/NewDogFinder/interview/recommend'
import {
  createInitialState,
  emptyValues,
  parseInterviewState,
  type CriteriaState,
  type CriterionAnswer,
  type GroupValues,
  type InterviewState,
} from '@/blocks/NewDogFinder/interview/types'

type Fill = {
  [G in CriterionGroup]?: {
    values: Partial<GroupValues[G]>
    status?: 'stated' | 'implied' | 'unknown'
    importance?: CriterionAnswer['importance']
  }
}

const noUpdates = (): CriteriaUpdates =>
  Object.fromEntries(
    Object.entries(createInitialState().criteria).map(([g, a]) => [
      g,
      { status: a.status, importance: a.importance, evidence: a.evidence, values: a.values },
    ]),
  ) as CriteriaUpdates

/** Builds criteria through mergeCriteria, the same path real answers take. */
const fill = (spec: Fill, criteria: CriteriaState = createInitialState().criteria): CriteriaState => {
  const updates = noUpdates() as Record<string, unknown>
  for (const [group, s] of Object.entries(spec) as [CriterionGroup, NonNullable<Fill[CriterionGroup]>][]) {
    updates[group] = {
      status: s.status ?? 'stated',
      importance: s.importance ?? 'normal',
      evidence: '',
      values: { ...emptyValues[group], ...s.values },
    }
  }
  return mergeCriteria(criteria, updates as CriteriaUpdates)
}

const stateFrom = (spec: Fill, overrides: Partial<InterviewState> = {}): InterviewState => {
  const criteria = fill(spec)
  return { ...createInitialState(), ...overrides, criteria, coverage: computeCoverage(criteria) }
}

/** Plans turns with no new answers until the interview recommends. */
const runUnanswered = (start: InterviewState): { asks: TurnAction[]; state: InterviewState } => {
  const asks: TurnAction[] = []
  let turn = planTurn(start)
  for (let i = 0; i < 20 && turn.action.type !== 'recommend'; i++) {
    asks.push(turn.action)
    turn = planTurn(turn.state)
  }
  return { asks, state: turn.state }
}

const ALL_HARD: Fill = {
  livingSpace: { values: { homeType: 'apartment', sizePreference: ['small'] } },
  allergies: { values: { hasAllergies: 'no' } },
  household: { values: { youngKids: 'no', olderKids: 'no', cats: 'no', otherDogs: 'no', smallPets: 'no' } },
  activity: { values: { level: 'moderate' } },
}

/** "I want to get a dog, I live in an apartment, my girlfriend has mild fur allergies" */
const APARTMENT_ALLERGIES: Fill = {
  livingSpace: { values: { homeType: 'apartment' } },
  allergies: { values: { hasAllergies: 'yes' } },
}

/** "I live in an apartment, I'm single and really lonely. I have no allergies and get a lot of exercise, but my apartment is small." */
const LONELY_SINGLE: Fill = {
  livingSpace: { values: { homeType: 'apartment', sizePreference: ['small'] } },
  allergies: { values: { hasAllergies: 'no' } },
  activity: { values: { level: 'high' } },
  household: { values: { youngKids: 'no', olderKids: 'no' }, status: 'implied' },
  softPrefs: { values: { affection: 'cuddly' }, status: 'implied' },
  careAndAlone: { values: {}, status: 'unknown', importance: 'high' },
}

describe('partial credit', () => {
  it('scores a partly answered group as implied with partial credit', () => {
    const stated = fill({ household: { values: { youngKids: 'no', olderKids: 'no' } } })
    expect(stated.household.status).toBe('implied')
    expect(groupCredit('household', stated.household)).toBeCloseTo(0.4)
    expect(computeCoverage(stated)).toBe(8)

    const implied = fill({ household: { values: { youngKids: 'no', olderKids: 'no' }, status: 'implied' } })
    expect(computeCoverage(implied)).toBe(4)
  })

  it('marks a group stated only when every weighted field was stated', () => {
    const criteria = fill(ALL_HARD)
    expect(criteria.household.status).toBe('stated')
    expect(computeCoverage(criteria)).toBe(80)
  })

  it('ignores weight-0 fields for coverage', () => {
    const criteria = fill({ allergies: { values: { wantsLowShedding: 'yes' } } })
    expect(criteria.allergies.status).toBe('implied')
    expect(computeCoverage(criteria)).toBe(0)
  })

  it('scores the lonely single example at about 64%', () => {
    expect(stateFrom(LONELY_SINGLE).coverage).toBe(64.25)
  })

  it('reaches 100 when every weighted field is stated', () => {
    const all = stateFrom({
      ...ALL_HARD,
      barking: { values: { tolerance: 'low' } },
      trainability: { values: { firstTimeOwner: 'yes', wantsEasyToTrain: 'yes' } },
      careAndAlone: { values: { hoursAlone: '2_to_4', groomingTolerance: 'medium' } },
      softPrefs: {
        values: { coatLength: 'short', colours: ['black'], breedGroups: ['herding'], longLifeImportant: 'yes', affection: 'cuddly', withStrangers: 'friendly' },
      },
    })
    expect(all.coverage).toBe(100)
  })
})

describe('skip criteria', () => {
  const skippable: Fill = {
    ...ALL_HARD,
    barking: { values: { tolerance: 'low' } },
    softPrefs: { values: { coatLength: 'short' } },
  }

  it('recommends straight away once every goal is met', () => {
    const state = stateFrom(skippable)
    expect(canSkipQuestions(state)).toBe(true)
    expect(planTurn(state).action).toEqual({ type: 'recommend' })
  })

  it('does not skip when a hard filter is only partly stated', () => {
    const state = stateFrom({ ...skippable, household: { values: { youngKids: 'no', olderKids: 'no' } } })
    expect(canSkipQuestions(state)).toBe(false)
  })

  it('does not skip without a size preference, even with the home known', () => {
    const state = stateFrom({ ...skippable, livingSpace: { values: { homeType: 'apartment' } } })
    expect(canSkipQuestions(state)).toBe(false)
    expect(planTurn(state).action).toEqual({ type: 'ask', group: 'livingSpace', fields: ['sizePreference'] })
  })

  it('does not count an implied soft preference', () => {
    const state = stateFrom({ ...skippable, softPrefs: { values: { coatLength: 'short' }, status: 'implied' } })
    expect(canSkipQuestions(state)).toBe(false)
  })

  it('keeps asking at high coverage until a soft preference is stated', () => {
    const state = stateFrom({
      ...ALL_HARD,
      barking: { values: { tolerance: 'low' } },
      trainability: { values: { firstTimeOwner: 'yes', wantsEasyToTrain: 'yes' } },
      careAndAlone: { values: { hoursAlone: '2_to_4', groomingTolerance: 'medium' } },
    })
    expect(state.coverage).toBe(100)
    expect(planTurn(state).action).toMatchObject({ type: 'ask', group: 'softPrefs' })
  })
})

describe('planTurn', () => {
  it('asks the apartment and allergies example about size, household, activity, then strong and soft', () => {
    const { asks, state } = runUnanswered(stateFrom(APARTMENT_ALLERGIES))
    const asked = asks.map((a) => (a.type === 'recommend' ? '' : `${a.group}:${a.fields.join('+')}`))
    expect(asked).toEqual([
      'activity:level',
      'livingSpace:sizePreference',
      'household:cats+otherDogs+smallPets',
      'household:youngKids+olderKids',
      'barking:tolerance',
      'softPrefs:coatLength',
    ])
    expect(state.stage).toBe('complete')
  })

  it('asks about one topic at a time', () => {
    const { asks } = runUnanswered(stateFrom({}))
    for (const action of asks) {
      if (action.type === 'recommend') continue
      const shared = SHARED_TOPICS.some((t) => action.fields.every((f) => t.includes(f)))
      expect(action.fields.length === 1 || shared).toBe(true)
    }
  })

  it('varies the number of questions with what is missing', () => {
    expect(runUnanswered(stateFrom({})).asks).toHaveLength(8)
    expect(runUnanswered(stateFrom(LONELY_SINGLE)).asks).toHaveLength(4)
    expect(runUnanswered(stateFrom({ ...ALL_HARD, barking: { values: { tolerance: 'low' } } })).asks).toHaveLength(1)
  })

  it('ranks importance into the gain', () => {
    const start = stateFrom({ allergies: { values: {}, status: 'unknown', importance: 'high' } })
    expect(openTopics(start, 'hard')[0]).toEqual({ group: 'allergies', tier: 'hard', fields: ['hasAllergies'], gain: 22.5 })
    expect(planTurn(start).action).toEqual({ type: 'ask', group: 'allergies', fields: ['hasAllergies'] })
  })

  it('asks a strong preference before a soft one once hard filters are covered', () => {
    expect(planTurn(stateFrom(ALL_HARD)).action).toMatchObject({ type: 'ask', group: 'barking' })
  })

  it('ends early when an answer meets every goal', () => {
    const first = planTurn(stateFrom({}))
    const criteria = fill(
      { ...ALL_HARD, barking: { values: { tolerance: 'low' } }, softPrefs: { values: { coatLength: 'short' } } },
      first.state.criteria,
    )
    const second = planTurn({ ...first.state, criteria })
    expect(second.action).toEqual({ type: 'recommend' })
    expect(second.state.asked).toHaveLength(1)
  })

  it(`never asks more than ${MAX_QUESTIONS} questions and keeps the strong and soft slots near the cap`, () => {
    const filler = { group: 'barking' as const, tier: 'strong' as const, fields: [] }
    const nearCap = stateFrom({}, { stage: 'questioning', asked: Array(MAX_QUESTIONS - 2).fill({ ...filler, tier: 'hard' }) })
    const { asks, state } = runUnanswered(nearCap)
    expect(asks.map((a) => (a.type === 'recommend' ? '' : a.group))).toEqual(['barking', 'softPrefs'])
    expect(state.asked).toHaveLength(MAX_QUESTIONS)
  })

  it('keeps recommending after the interview is complete', () => {
    const done = planTurn(stateFrom({ ...ALL_HARD, barking: { values: { tolerance: 'low' } }, softPrefs: { values: { coatLength: 'long' } } })).state
    expect(done.stage).toBe('complete')
    expect(planTurn(done).action).toEqual({ type: 'recommend' })
  })
})

describe('clarifications', () => {
  const listens = { group: 'trainability' as const, phrase: 'listens', options: ['easy to teach', 'comes back when called'] }

  it('clarifies when the next question is for that group', () => {
    const spec: Fill = { ...ALL_HARD, careAndAlone: { values: { hoursAlone: 'over_8' } } }
    const otherGroup = stateFrom(ALL_HARD, { pendingClarifications: [listens] })
    expect(planTurn(otherGroup).action).toMatchObject({ type: 'ask', group: 'barking' })

    const activity = { group: 'activity' as const, phrase: 'active', options: ['daily runs', 'room to roam'] }
    const { state, action } = planTurn(
      stateFrom({ ...spec, activity: { values: { level: 'high' }, status: 'implied' } }, { pendingClarifications: [activity] }),
    )
    expect(action).toEqual({ type: 'clarify', fields: ['level'], ...activity })
    expect(state.pendingGroup).toBe('activity')
  })

  it('drops clarifications for stated groups and caps them', () => {
    const criteria = fill({ trainability: { values: { firstTimeOwner: 'yes', wantsEasyToTrain: 'yes' } } })
    const barking = { group: 'barking' as const, phrase: 'quiet', options: ['silent', 'alerts'] }
    const single = { group: 'activity' as const, phrase: 'active', options: ['runs'] }
    expect(nextClarifications(criteria, [listens, single, barking, barking, barking])).toEqual([barking, barking])
  })
})

describe('mergeCriteria', () => {
  it('never lets an implied update overwrite a stated field, but a newer stated one can', () => {
    const stated = fill({ activity: { values: { level: 'low' } } })
    expect(stated.activity.statedFields).toEqual(['level'])

    const afterImplied = fill({ activity: { values: { level: 'high' }, status: 'implied' } }, stated)
    expect(afterImplied.activity.values.level).toBe('low')
    expect(afterImplied.activity.status).toBe('stated')

    const restated = fill({ activity: { values: { level: 'very_high' } } }, afterImplied)
    expect(restated.activity.values.level).toBe('very_high')
  })

  it('upgrades an implied field when it is later stated', () => {
    const implied = fill({ household: { values: { cats: 'yes' }, status: 'implied' } })
    expect(implied.household.statedFields).toEqual([])
    const stated = fill({ household: { values: { cats: 'yes' } } }, implied)
    expect(stated.household.statedFields).toEqual(['cats'])
  })

  it('carries over high importance from an update with no values', () => {
    const criteria = fill({ careAndAlone: { values: {}, status: 'unknown', importance: 'high' } })
    expect(criteria.careAndAlone.importance).toBe('high')
    expect(criteria.careAndAlone.status).toBe('unknown')
  })

  it('leaves untouched groups unchanged', () => {
    const criteria = fill({ household: { values: { cats: 'yes' } } })
    expect(criteria.household.values.cats).toBe('yes')
    expect(criteria.livingSpace.status).toBe('unknown')
  })
})

const breed = (id: string, overrides: Partial<BreedCandidate> = {}): BreedCandidate => ({
  id,
  name: id,
  size_category: 'medium',
  hypoallergenic: false,
  breed_group: 'Sporting',
  life_span_max: 12,
  temperament: [],
  apartment_friendly: true,
  scores: { energy_level: 3, shedding_level: 3 },
  colours: ['black'],
  distance: null,
  ...overrides,
})

describe('rankBreeds', () => {
  it('applies hard filters and ranks by closeness to targets', () => {
    const criteria = fill({
      allergies: { values: { hasAllergies: 'yes' }, importance: 'high' },
      activity: { values: { level: 'low' } },
    })

    const ranked = rankBreeds(
      [
        breed('shedder', { scores: { energy_level: 2, shedding_level: 5 } }),
        breed('poodle', { hypoallergenic: true, scores: { energy_level: 4, shedding_level: 1 } }),
        breed('bichon', { hypoallergenic: true, scores: { energy_level: 2, shedding_level: 1 } }),
        breed('maltese', { scores: { energy_level: 3, shedding_level: 2 } }),
      ],
      criteria,
    )
    expect(ranked.map((b) => b.id)).toEqual(['bichon', 'poodle', 'maltese'])
  })

  it('relaxes the lowest-weight filter first when fewer than 3 breeds pass', () => {
    const criteria = fill({
      livingSpace: { values: { homeType: 'apartment' } },
      softPrefs: { values: { colours: ['red'] } },
    })

    const ranked = rankBreeds(
      [breed('a', { colours: ['red'] }), breed('b'), breed('c'), breed('giant', { size_category: 'giant', colours: ['red'] })],
      criteria,
    )
    expect(ranked.map((b) => b.id).sort()).toEqual(['a', 'b', 'c'])
  })

  const bigInApartment = fill({ livingSpace: { values: { homeType: 'apartment', sizePreference: ['large'] } } })
  const big = (id: string, apartment: boolean) =>
    breed(id, { size_category: 'large', apartment_friendly: apartment, scores: { adaptability: apartment ? 5 : 2 } })

  it('puts the stated size ahead of the apartment, ranking apartment-friendly breeds first within it', () => {
    const ranked = rankBreeds(
      [big('mastiff', false), big('greyhound', true), big('shepherd', false), breed('beagle'), breed('pug', { size_category: 'small' })],
      bigInApartment,
    )
    expect(ranked.map((b) => b.id)).toEqual(['greyhound', 'mastiff', 'shepherd'])
  })

  it('keeps a large breed that is not apartment friendly as the top pick and adds a smaller option', () => {
    const candidates = [
      big('mastiff', false),
      big('dane', false),
      big('shepherd', false),
      breed('beagle'),
      breed('notFriendly', { apartment_friendly: false }),
      breed('pug', { size_category: 'small' }),
    ]
    const ranked = rankBreeds(candidates, bigInApartment)
    expect(ranked[0]?.apartment_friendly).toBe(false)
    expect(alsoConsider(candidates, bigInApartment, ranked)?.id).toBe('beagle')
  })

  it('adds no smaller option outside an apartment or when the top picks suit the home', () => {
    const house = fill({ livingSpace: { values: { homeType: 'house_yard', sizePreference: ['large'] } } })
    const candidates = [big('mastiff', false), big('dane', false), big('shepherd', false), breed('beagle')]
    expect(alsoConsider(candidates, house, rankBreeds(candidates, house))).toBeNull()

    const friendly = [big('a', true), big('b', true), big('c', true), breed('beagle')]
    expect(alsoConsider(friendly, bigInApartment, rankBreeds(friendly, bigInApartment))).toBeNull()
  })
})

describe('coat length', () => {
  const targetFor = (length: 'short' | 'medium' | 'long') =>
    buildTargets(fill({ softPrefs: { values: { coatLength: length } } })).find(
      (target) => target.value(breed('x', { scores: { hair_length: 3 } })) === 3,
    )?.target

  it('maps short, medium and long onto hair_length 2, 3 and 4', () => {
    expect(targetFor('short')).toBe(2)
    expect(targetFor('medium')).toBe(3)
    expect(targetFor('long')).toBe(4)
  })

  it('keeps an interview saved before coat length existed', () => {
    const saved = createInitialState()
    saved.searchSummary = 'a small quiet dog'
    delete (saved.criteria.softPrefs.values as { coatLength?: string }).coatLength
    const parsed = parseInterviewState(saved)
    expect(parsed.searchSummary).toBe('a small quiet dog')
    expect(parsed.criteria.softPrefs.values.coatLength).toBe('unknown')
  })
})

describe('countPassing', () => {
  it('counts the pool after the same relaxation as ranking', () => {
    const criteria = fill({
      livingSpace: { values: { homeType: 'apartment' } },
      softPrefs: { values: { colours: ['red'] } },
    })
    const candidates = [
      breed('a', { colours: ['red'] }),
      breed('b'),
      breed('c'),
      breed('giant', { size_category: 'giant', colours: ['red'] }),
    ]
    expect(countPassing(candidates, criteria)).toEqual({ totalBreeds: 4, matchingBreeds: 3 })
  })

  it('counts every breed before any filter applies', () => {
    expect(countPassing([breed('a'), breed('b')], createInitialState().criteria)).toEqual({
      totalBreeds: 2,
      matchingBreeds: 2,
    })
  })
})

describe('final question flag', () => {
  it('is set when the question just asked meets the last goal', () => {
    const { state, action } = planTurn(stateFrom({ ...ALL_HARD, barking: { values: { tolerance: 'low' } } }))
    expect(action.type).toBe('ask')
    expect(remainingQuestions(state)).toBe(0)
  })

  it('is not set while questions remain', () => {
    const { state, action } = planTurn(stateFrom(APARTMENT_ALLERGIES))
    expect(action.type).toBe('ask')
    expect(remainingQuestions(state)).toBe(5)
  })
})
