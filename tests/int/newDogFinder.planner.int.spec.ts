import { describe, expect, it } from 'vitest'
import type { CriterionGroup } from '@/blocks/NewDogFinder/interview/criteria'
import { mergeCriteria, nextClarifications, type CriteriaUpdates } from '@/blocks/NewDogFinder/interview/extract'
import { groupCredit } from '@/blocks/NewDogFinder/interview/fields'
import {
  canSkipQuestions,
  computeCoverage,
  planTurn,
  questionsFor,
  rankGroups,
  remainingQuestions,
} from '@/blocks/NewDogFinder/interview/planner'
import { countPassing, rankBreeds, type BreedCandidate } from '@/blocks/NewDogFinder/interview/recommend'
import {
  createInitialState,
  emptyValues,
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

const ALL_HARD: Fill = {
  livingSpace: { values: { homeType: 'apartment' } },
  allergies: { values: { hasAllergies: 'no' } },
  household: { values: { youngKids: 'no', olderKids: 'no', cats: 'no', otherDogs: 'no', smallPets: 'no' } },
  activity: { values: { level: 'moderate' } },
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
    expect(computeCoverage(criteria)).toBe(75)
  })

  it('ignores weight-0 fields for coverage', () => {
    const criteria = fill({ livingSpace: { values: { sizePreference: ['small'] } } })
    expect(criteria.livingSpace.status).toBe('implied')
    expect(computeCoverage(criteria)).toBe(0)
  })

  it('scores the lonely single example at about 59%', () => {
    expect(stateFrom(LONELY_SINGLE).coverage).toBe(59.25)
  })

  it('reaches 100 when every weighted field is stated', () => {
    const all = stateFrom({
      ...ALL_HARD,
      barking: { values: { tolerance: 'low' } },
      trainability: { values: { firstTimeOwner: 'yes', wantsEasyToTrain: 'yes' } },
      careAndAlone: { values: { hoursAlone: '2_to_4', groomingTolerance: 'medium' } },
      softPrefs: {
        values: { colours: ['black'], breedGroups: ['herding'], longLifeImportant: 'yes', affection: 'cuddly', withStrangers: 'friendly' },
      },
    })
    expect(all.coverage).toBe(100)
  })
})

describe('questionsFor', () => {
  it.each([
    [0, 3],
    [59.9, 3],
    [60, 2],
    [69.9, 2],
    [70, 1],
    [94.9, 1],
    [95, 0],
    [100, 0],
  ])('coverage %d asks %d questions', (coverage, expected) => {
    expect(questionsFor(coverage)).toBe(expected)
  })
})

describe('skip criteria', () => {
  const skippable: Fill = {
    ...ALL_HARD,
    barking: { values: { tolerance: 'low' } },
    softPrefs: { values: { colours: ['black'] } },
  }

  it('short-circuits to zero questions at any coverage', () => {
    const state = stateFrom(skippable)
    expect(state.coverage).toBe(84)
    expect(canSkipQuestions(state)).toBe(true)
    const { state: next, action } = planTurn(state)
    expect(next.questionBudget).toBe(0)
    expect(action).toEqual({ type: 'recommend' })
  })

  it('does not skip when a hard filter is only partly stated', () => {
    const state = stateFrom({ ...skippable, household: { values: { youngKids: 'no', olderKids: 'no' } } })
    expect(canSkipQuestions(state)).toBe(false)
  })

  it('does not count an implied soft preference', () => {
    const state = stateFrom({ ...skippable, softPrefs: { values: { colours: ['black'] }, status: 'implied' } })
    expect(canSkipQuestions(state)).toBe(false)
  })

  it('skips at 95% or more even when the criteria fail', () => {
    const state = stateFrom({
      ...ALL_HARD,
      barking: { values: { tolerance: 'low' } },
      trainability: { values: { firstTimeOwner: 'yes', wantsEasyToTrain: 'yes' } },
      careAndAlone: { values: { hoursAlone: '2_to_4', groomingTolerance: 'medium' } },
    })
    expect(state.coverage).toBe(95)
    expect(canSkipQuestions(state)).toBe(false)
    expect(planTurn(state).action).toEqual({ type: 'recommend' })
  })
})

describe('planTurn', () => {
  it('gives a vague opener 3 questions and asks an unknown hard filter first', () => {
    const { state, action } = planTurn(stateFrom({}))
    expect(state.questionBudget).toBe(3)
    expect(action).toEqual({ type: 'ask', group: 'livingSpace' })
    expect(state.pendingGroup).toBe('livingSpace')
  })

  it('asks the lonely single example household, then a strong preference, then a soft preference', () => {
    const first = planTurn(stateFrom(LONELY_SINGLE))
    expect(first.state.questionBudget).toBe(3)
    expect(first.action).toEqual({ type: 'ask', group: 'household' })

    const second = planTurn(first.state)
    expect(second.action.type).toBe('ask')
    expect(second.state.asked.at(-1)?.tier).toBe('strong')

    const third = planTurn(second.state)
    expect(third.action).toEqual({ type: 'ask', group: 'softPrefs' })

    expect(planTurn(third.state).action).toEqual({ type: 'recommend' })
  })

  it('ranks importance into the gain', () => {
    const start = stateFrom({ allergies: { values: {}, status: 'unknown', importance: 'high' } })
    expect(start.criteria.allergies.importance).toBe('high')
    expect(rankGroups(start)[0]).toEqual({ group: 'allergies', gain: 22.5 })
    expect(planTurn(start).action).toEqual({ type: 'ask', group: 'allergies' })
  })

  it('asks strong over soft when the budget is a single question', () => {
    const { state, action } = planTurn(stateFrom(ALL_HARD))
    expect(state.coverage).toBe(75)
    expect(state.questionBudget).toBe(1)
    expect(action).toEqual({ type: 'ask', group: 'trainability' })
  })

  it('puts a soft preference last once a strong preference is stated', () => {
    const { state, action } = planTurn(
      stateFrom({
        ...ALL_HARD,
        barking: { values: { tolerance: 'low' } },
        trainability: { values: { firstTimeOwner: 'yes', wantsEasyToTrain: 'yes' } },
      }),
    )
    expect(state.coverage).toBe(90)
    expect(state.questionBudget).toBe(1)
    expect(action).toEqual({ type: 'ask', group: 'softPrefs' })
  })

  it('lets an unknown hard filter preempt reserved slots', () => {
    const { livingSpace: _skip, ...rest } = ALL_HARD
    const { action } = planTurn(stateFrom(rest))
    expect(action).toEqual({ type: 'ask', group: 'livingSpace' })
  })

  it('ends early when an answer meets the skip criteria', () => {
    const first = planTurn(stateFrom({}))
    expect(first.state.questionBudget).toBe(3)

    const criteria = fill(
      { ...ALL_HARD, barking: { values: { tolerance: 'low' } }, softPrefs: { values: { colours: ['black'] } } },
      first.state.criteria,
    )
    const second = planTurn({ ...first.state, criteria })
    expect(second.action).toEqual({ type: 'recommend' })
    expect(second.state.asked).toHaveLength(1)
  })

  it('never asks more than 3 questions', () => {
    let turn = planTurn(stateFrom({}))
    for (let i = 0; i < 5 && turn.action.type === 'ask'; i++) turn = planTurn(turn.state)
    expect(turn.state.asked).toHaveLength(3)
    expect(turn.action).toEqual({ type: 'recommend' })
  })

  it('keeps recommending after the interview is complete', () => {
    const done = planTurn(stateFrom({ ...ALL_HARD, barking: { values: { tolerance: 'low' } }, softPrefs: { values: { colours: ['red'] } } })).state
    expect(done.stage).toBe('complete')
    expect(planTurn(done).action).toEqual({ type: 'recommend' })
  })
})

describe('clarifications', () => {
  const listens = { group: 'trainability' as const, phrase: 'listens', options: ['easy to teach', 'comes back when called'] }

  it('clarifies when the slot already goes to that group', () => {
    const { state, action } = planTurn(stateFrom(ALL_HARD, { pendingClarifications: [listens] }))
    expect(action).toEqual({ type: 'clarify', ...listens })
    expect(state.asked).toEqual([{ group: 'trainability', tier: 'strong' }])
    expect(state.pendingGroup).toBe('trainability')
    expect(remainingQuestions(state)).toBe(0)
  })

  it('does not displace a reserved slot', () => {
    const barking = { group: 'barking' as const, phrase: 'not too much', options: ['near silent', 'alerts only'] }
    const { action } = planTurn(stateFrom(ALL_HARD, { pendingClarifications: [barking] }))
    expect(action).toEqual({ type: 'ask', group: 'trainability' })
  })

  it('does not displace an unknown hard filter', () => {
    const active = { group: 'activity' as const, phrase: 'active', options: ['daily runs', 'room to roam'] }
    expect(planTurn(stateFrom({}, { pendingClarifications: [active] })).action).toEqual({ type: 'ask', group: 'livingSpace' })
  })

  it('takes a free slot when it outranks the next group', () => {
    const active = { group: 'activity' as const, phrase: 'active', options: ['daily runs', 'room to roam'] }
    const spec: Fill = {
      ...LONELY_SINGLE,
      activity: { values: { level: 'high' }, importance: 'high' },
      household: { values: { youngKids: 'no', olderKids: 'no' }, status: 'implied', importance: 'low' },
    }
    expect(planTurn(stateFrom(spec)).action).toEqual({ type: 'ask', group: 'household' })
    expect(planTurn(stateFrom(spec, { pendingClarifications: [active] })).action).toEqual({ type: 'clarify', ...active })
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
})

describe('countPassing', () => {
  it('counts breeds passing every hard filter, without relaxation', () => {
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
    expect(countPassing(candidates, criteria)).toEqual({ totalBreeds: 4, matchingBreeds: 1 })
  })

  it('counts every breed before any filter applies', () => {
    expect(countPassing([breed('a'), breed('b')], createInitialState().criteria)).toEqual({
      totalBreeds: 2,
      matchingBreeds: 2,
    })
  })
})

describe('final question flag', () => {
  it('is set when the question just asked uses the last of the budget', () => {
    const { state, action } = planTurn(stateFrom(ALL_HARD))
    expect(action.type).toBe('ask')
    expect(remainingQuestions(state)).toBe(0)
  })

  it('is not set while questions remain', () => {
    const { state, action } = planTurn(stateFrom({}))
    expect(action.type).toBe('ask')
    expect(remainingQuestions(state)).toBe(2)
  })
})
