import { dogQuery } from '@/utilities/dogDb'
import { CRITERIA, FIELD_PROMPTS, type CriterionGroup } from './criteria'
import { missingFields } from './fields'
import { rewordQuestion } from './phrase'
import type { InterviewState } from './types'

type PromptRow = { criterion_key: string; position: number; prompt: string }

let promptCache: Promise<PromptRow[]> | null = null

/** Rows from interview_prompts, loaded once per server process. */
const loadStoredPrompts = (): Promise<PromptRow[]> => {
  promptCache ??= dogQuery<PromptRow>(
    'SELECT criterion_key, position, prompt FROM interview_prompts ORDER BY criterion_key, position',
  ).catch((error) => {
    promptCache = null
    throw error
  })
  return promptCache
}

/** The stored interview_prompts question for one topic, reworded to ask only about that topic. */
export const pickQuestion = async (
  state: InterviewState,
  group: CriterionGroup,
  fields: string[],
  said: string[],
): Promise<string> => {
  const rows = await loadStoredPrompts()
  const missing = fields.length > 0 ? fields : missingFields(group, state.criteria[group]).slice(0, 1)
  const target = FIELD_PROMPTS[missing[0] ?? '']
  const exact = target
    ? rows.find((row) => row.criterion_key === target.criterionKey && Number(row.position) === target.position)
    : undefined
  const fallback = CRITERIA[group].promptKeys
    .map((key) => rows.find((row) => row.criterion_key === key))
    .find(Boolean)

  const prompt = (exact ?? fallback)?.prompt
  if (!prompt) throw new Error(`NewDogFinder: no stored interview prompt for ${group}`)
  const alternatives = rows
    .filter((row) => CRITERIA[group].promptKeys.includes(row.criterion_key) && row.prompt !== prompt)
    .sort((a, b) => Number(a.criterion_key !== exact?.criterion_key) - Number(b.criterion_key !== exact?.criterion_key))
    .map((row) => row.prompt)
  return rewordQuestion(state, group, prompt, missing, said, alternatives)
}
