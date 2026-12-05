import { describe, expect, it } from 'vitest'
import type { CriterionGroup } from '@/blocks/NewDogFinder/interview/criteria'
import { mergeCriteria, type CriteriaUpdates } from '@/blocks/NewDogFinder/interview/extract'
import {
  computeCoverage,
  planTurn,
  questionsFor,
  rankGroups,
} from '@/blocks/NewDogFinder/interview/planner'
import { rankBreeds, type BreedCandidate } from '@/blocks/NewDogFinder/interview/recommend'
import {
  createInitialState,
  type CriterionAnswer,
  type InterviewState,
} from '@/blocks/NewDogFinder/interview/types'

type Status = CriterionAnswer['status']

const stateWith = (
  statuses: Partial<Record<CriterionGroup, Status>>,
  overrides: Partial<InterviewState> = {},
): InterviewState => {
  const state = createInitialState()
  for (const [group, status] of Object.entries(statuses) as [CriterionGroup, Status][]) {
    state.criteria[group].status = status
  }
  return { ...state, ...overrides, coverage: computeCoverage(state.criteria) }
}

const ALL_HARD = { livingSpace: 'stated', allergies: 'stated', household: 'stated', activity: 'stated' } as const

describe('computeCoverage', () => {
  it('weights stated as full credit and implied as half', () => {
    expect(computeCoverage(createInitialState().criteria)).toBe(0)
    expect(computeCoverage(stateWith(ALL_HARD).criteria)).toBe(75)
    expect(computeCoverage(stateWith({ livingSpace: 'implied', barking: 'stated' }).criteria)).toBe(17)
  })

  it('reaches 100 when every group is stated', () => {
    const all = stateWith({ ...ALL_HARD, barking: 'stated', trainability: 'stated', careAndAlone: 'stated', softPrefs: 'stated' })
    expect(all.coverage).toBe(100)
  })
})

describe('questionsFor', () => {
  it.each([
    [0, 3],
    [34.9, 3],
    [35, 2],
    [54.9, 2],
    [55, 1],
    [74.9, 1],
    [75, 0],
    [100, 0],
  ])('coverage %d asks %d questions', (coverage, expected) => {
    expect(questionsFor(coverage)).toBe(expected)
  })
})

describe('planTurn', () => {
  it('gives a vague opener the full 3-question budget and asks a hard filter first', () => {
    const { state, action } = planTurn(stateWith({}))
    expect(state.questionBudget).toBe(3)
    expect(action).toEqual({ type: 'ask', group: 'livingSpace' })
    expect(state.pendingGroup).toBe('livingSpace')
  })

  it('asks nothing when the opener already reaches the target', () => {
    const { state, action } = planTurn(stateWith({ ...ALL_HARD, barking: 'stated' }))
    expect(state.coverage).toBe(82)
    expect(state.questionBudget).toBe(0)
    expect(action).toEqual({ type: 'recommend' })
    expect(state.stage).toBe('complete')
  })

  it('asks one strong preference at 75-79% when none is known', () => {
    const { state, action } = planTurn(stateWith(ALL_HARD))
    expect(state.questionBudget).toBe(1)
    expect(action).toEqual({ type: 'ask', group: 'trainability' })
  })

  it('ranks importance into the gain', () => {
    const start = stateWith({})
    start.criteria.allergies.importance = 'high'
    expect(rankGroups(start)[0]).toEqual({ group: 'allergies', gain: 22.5 })
    expect(planTurn(start).action).toEqual({ type: 'ask', group: 'allergies' })
  })

  it('reserves the last slot for a strong preference when the budget is 2 or more', () => {
    const first = planTurn(stateWith({ livingSpace: 'stated', household: 'stated' }))
    expect(first.state.questionBudget).toBe(2)
    expect(first.action).toEqual({ type: 'ask', group: 'activity' })

    // The answer added nothing, so a hard filter is still unknown, but the reserved slot goes to a strong preference.
    const second = planTurn(first.state)
    expect(second.action).toEqual({ type: 'ask', group: 'trainability' })
  })

  it('puts a hard-filter gap first when only one question is budgeted', () => {
    const { state, action } = planTurn(stateWith({ livingSpace: 'stated', household: 'stated', allergies: 'stated' }))
    expect(state.questionBudget).toBe(1)
    expect(action).toEqual({ type: 'ask', group: 'activity' })
  })

  it('uses a single budgeted question on a strong preference once every hard filter is at least implied', () => {
    const { state, action } = planTurn(
      stateWith({ livingSpace: 'stated', household: 'stated', activity: 'stated', allergies: 'implied' }),
    )
    expect(state.coverage).toBe(67.5)
    expect(state.questionBudget).toBe(1)
    expect(action).toEqual({ type: 'ask', group: 'trainability' })
  })

  it('ends early when an answer covers more than was asked', () => {
    const first = planTurn(stateWith({}))
    expect(first.state.questionBudget).toBe(3)

    const answered = { ...first.state }
    answered.criteria = structuredClone(first.state.criteria)
    for (const g of ['livingSpace', 'allergies', 'household', 'activity', 'barking'] as const) {
      answered.criteria[g].status = 'stated'
    }
    const second = planTurn(answered)
    expect(second.action).toEqual({ type: 'recommend' })
    expect(second.state.asked).toHaveLength(1)
  })

  it('never asks more than 3 questions', () => {
    let turn = planTurn(stateWith({}))
    for (let i = 0; i < 5 && turn.action.type === 'ask'; i++) turn = planTurn(turn.state)
    expect(turn.state.asked).toHaveLength(3)
    expect(turn.action).toEqual({ type: 'recommend' })
  })

  it('keeps recommending after the interview is complete', () => {
    const done = planTurn(stateWith({ ...ALL_HARD, barking: 'stated' })).state
    expect(planTurn(done).action).toEqual({ type: 'recommend' })
  })
})

const noUpdates = (): CriteriaUpdates => createInitialState().criteria as CriteriaUpdates

describe('mergeCriteria', () => {
  it('lets a newer stated answer override and never downgrades stated to implied', () => {
    const start = createInitialState().criteria
    const first = noUpdates()
    first.activity = { status: 'stated', importance: 'normal', evidence: 'short walks', values: { level: 'low' } }
    const merged = mergeCriteria(start, first)
    expect(merged.activity.values.level).toBe('low')

    const implied = noUpdates()
    implied.activity = { status: 'implied', importance: 'normal', evidence: 'hikes', values: { level: 'high' } }
    const afterImplied = mergeCriteria(merged, implied)
    expect(afterImplied.activity.status).toBe('stated')
    expect(afterImplied.activity.values.level).toBe('low')

    const restated = noUpdates()
    restated.activity = { status: 'stated', importance: 'high', evidence: 'daily runs', values: { level: 'very_high' } }
    expect(mergeCriteria(afterImplied, restated).activity.values.level).toBe('very_high')
  })

  it('credits groups the question did not ask about and keeps unknown updates as no change', () => {
    const updates = noUpdates()
    updates.household = {
      status: 'stated',
      importance: 'high',
      evidence: 'we have a cat',
      values: { youngKids: 'unknown', olderKids: 'unknown', cats: 'yes', otherDogs: 'unknown', smallPets: 'unknown' },
    }
    const merged = mergeCriteria(createInitialState().criteria, updates)
    expect(merged.household.values.cats).toBe('yes')
    expect(merged.livingSpace.status).toBe('unknown')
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
    const criteria = createInitialState().criteria
    criteria.allergies = { status: 'stated', importance: 'high', evidence: '', values: { hasAllergies: 'yes', wantsLowShedding: 'unknown' } }
    criteria.activity = { status: 'stated', importance: 'normal', evidence: '', values: { level: 'low' } }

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
    const criteria = createInitialState().criteria
    criteria.livingSpace.values.homeType = 'apartment'
    criteria.softPrefs.values.colours = ['red']

    const ranked = rankBreeds(
      [breed('a', { colours: ['red'] }), breed('b'), breed('c'), breed('giant', { size_category: 'giant', colours: ['red'] })],
      criteria,
    )
    expect(ranked.map((b) => b.id).sort()).toEqual(['a', 'b', 'c'])
  })
})
