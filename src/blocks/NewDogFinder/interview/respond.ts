import { z } from 'zod'
import { dogQuery } from '@/utilities/dogDb'
import { CRITERIA, FIELD_LABELS, type CriterionGroup } from './criteria'
import { missingFields } from './fields'
import { callStrict } from './model'
import type { InterviewState } from './types'

let promptCache: Promise<Map<string, string[]>> | null = null

/** Example questions from interview_prompts, loaded once per server process. */
const loadExamplePrompts = (): Promise<Map<string, string[]>> => {
  promptCache ??= dogQuery<{ criterion_key: string; prompt: string }>(
    'SELECT criterion_key, prompt FROM interview_prompts ORDER BY criterion_key, position',
  )
    .then((rows) => {
      const map = new Map<string, string[]>()
      for (const row of rows) map.set(row.criterion_key, [...(map.get(row.criterion_key) ?? []), row.prompt])
      return map
    })
    .catch((error) => {
      console.error('NewDogFinder: failed to load interview_prompts', error)
      promptCache = null
      return new Map()
    })
  return promptCache
}

const writeQuestionSchema = z.object({
  message: z.string().describe('The full chat reply: a brief acknowledgement, then exactly one question'),
})

const SYSTEM_PROMPT = `You are NewDogFinder, a friendly assistant interviewing someone to recommend a dog breed.
Write the next chat message:
- Start with one short sentence that reflects what you just learned, in plain words. Do not list everything back.
- Then ask exactly one question about the target topic, focused on the missing details listed. You may fold in a second missing detail from the same topic if it reads naturally.
- Keep it under 60 words. No lists, no breed suggestions yet, no mention of scores, coverage or criteria.
- Use the example questions only as inspiration for wording.`

export const writeQuestion = async (
  state: InterviewState,
  group: CriterionGroup,
  userMessage: string,
): Promise<string> => {
  const definition = CRITERIA[group]
  const examples = await loadExamplePrompts()
  const exampleLines = definition.promptKeys.flatMap((key) => examples.get(key) ?? []).slice(0, 6)
  const questionsLeft = (state.questionBudget ?? 0) - state.asked.length
  const missing = missingFields(group, state.criteria[group]).map((field) => FIELD_LABELS[field] ?? field)
  const focus =
    group === 'softPrefs'
      ? 'Ask about the one missing preference below that seems most relevant to what we know about them.'
      : 'Ask about the missing details below, starting with the first. Do not re-ask details they already gave.'

  const user = `Target topic: ${definition.label}. ${definition.description}
Missing details, most important first: ${missing.length ? missing.join('; ') : '(none)'}
${focus}
Example questions:
${exampleLines.length ? exampleLines.map((q) => `- ${q}`).join('\n') : '- (none)'}

What we know so far: ${state.searchSummary || '(nothing yet)'}
Their latest message: """${userMessage}"""
${questionsLeft === 0 ? 'This is the last question before recommendations.' : ''}`

  const { message } = await callStrict(writeQuestionSchema, 'write_question', SYSTEM_PROMPT, user, 400)
  return message.trim()
}
