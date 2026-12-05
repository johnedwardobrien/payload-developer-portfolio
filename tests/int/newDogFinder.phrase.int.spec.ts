import { beforeEach, describe, expect, it, vi } from 'vitest'
import { recordCriteriaSchema } from '@/blocks/NewDogFinder/interview/extract'
import { callStrict } from '@/blocks/NewDogFinder/interview/model'
import { clarifyingReference, rewordQuestion } from '@/blocks/NewDogFinder/interview/phrase'
import { createInitialState } from '@/blocks/NewDogFinder/interview/types'

vi.mock('@/blocks/NewDogFinder/interview/model', () => ({ callStrict: vi.fn() }))

const mockedCall = vi.mocked(callStrict)
const STORED = 'Are there children living in or regularly visiting your home? How old are they?'

describe('rewordQuestion', () => {
  beforeEach(() => {
    mockedCall.mockReset()
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  it('returns the reworded single question', async () => {
    mockedCall.mockResolvedValue({ question: 'How old are the kids?' })
    const state = createInitialState()
    expect(await rewordQuestion(state, 'household', STORED, ['youngKids', 'olderKids'], ['I have 10 kids'])).toBe('How old are the kids?')

    const user = mockedCall.mock.calls[0]![3]
    expect(user).toContain(STORED)
    expect(user).toContain('young children (under about 8) (unknown)')
    expect(user).toContain('- I have 10 kids')
  })

  it('retries once with the rejection reason before falling back', async () => {
    mockedCall
      .mockResolvedValueOnce({ question: 'Got it! How old are they? Any pets?' })
      .mockResolvedValueOnce({ question: 'How old are the kids?' })
    expect(await rewordQuestion(createInitialState(), 'household', STORED, [], [])).toBe('How old are the kids?')
    expect(mockedCall).toHaveBeenCalledTimes(2)
    expect(mockedCall.mock.calls[1]![3]).toContain('rejected')
  })

  it('falls back to the first single-topic alternative when the reference breaks the rules', async () => {
    mockedCall.mockRejectedValue(new Error('down'))
    const alternatives = ['Any pets? Any kids?', 'Do you have a cat?']
    expect(await rewordQuestion(createInitialState(), 'household', STORED, [], [], alternatives)).toBe('Do you have a cat?')
  })

  it('falls back to the stored prompt when the call fails', async () => {
    mockedCall.mockRejectedValue(new Error('down'))
    expect(await rewordQuestion(createInitialState(), 'household', STORED, ['youngKids'], [])).toBe(STORED)
  })

  it('falls back when the result is empty or more than one question', async () => {
    mockedCall.mockResolvedValue({ question: '  ' })
    expect(await rewordQuestion(createInitialState(), 'household', STORED, [], [])).toBe(STORED)

    mockedCall.mockResolvedValue({ question: 'Got it! How old are they? Any pets?' })
    expect(await rewordQuestion(createInitialState(), 'household', STORED, [], [])).toBe(STORED)
  })
})

describe('clarifyingReference', () => {
  it('lists the readings as one question', () => {
    expect(clarifyingReference('listens', ['easy to teach', 'comes back when called'])).toBe(
      'By "listens", do you mean easy to teach, or comes back when called?',
    )
  })
})

describe('ambiguity schema', () => {
  it('accepts ambiguities alongside updates', () => {
    const shape = recordCriteriaSchema.shape.ambiguities
    expect(
      shape.parse([{ group: 'trainability', phrase: 'listens', options: ['easy to teach', 'good recall'] }]),
    ).toHaveLength(1)
    expect(() => shape.parse([{ group: 'nope', phrase: 'x', options: [] }])).toThrow()
  })
})
