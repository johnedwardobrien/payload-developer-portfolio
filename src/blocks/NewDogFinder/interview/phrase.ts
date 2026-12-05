import { z } from 'zod'
import { CRITERIA, FIELD_LABELS, type CriterionGroup } from './criteria'
import { isFieldStated, isKnown } from './fields'
import { callStrict } from './model'
import type { InterviewState } from './types'

const questionSchema = z.object({
  question: z.string().describe('The single question to send, and nothing else'),
})

const SYSTEM_PROMPT = `You reword one interview question for a person choosing a dog breed.

Rules:
- Output exactly one question. No preamble, acknowledgement, explanation, greeting or follow-on text.
- Never ask about anything already known. Ask only for the missing details. For example, if they said "two kids" but not their ages, ask "How old are the kids?"
- Ask about exactly one topic. Never join two topics with "and" or "or" (not "Do you like a colour, and do you prefer cuddly or independent?"). Several missing details are listed only when they are the same topic, like kids of different ages or different kinds of pets.
- When asking about preferred size, never suggest a size from their home. You may add that any size can work with the right breed.
- Questions about cats, other dogs or small pets must ask about pets that already live in the home, never pets in general. Wild or visiting animals and future plans are different things. Say "other pets already living in your home", not "any pets".
- For details marked "implied", confirm the guess instead of asking from scratch.
- Keep the meaning of the reference question. Stay under about 20 words.
- When there are no missing details, ask the reference question in plain words.`

/** Plain-text view of what is known and missing for the group, for the reword prompt. */
const describeGroup = (state: InterviewState, group: CriterionGroup, missing: string[]): string => {
  const answer = state.criteria[group]
  const values = answer.values as Record<string, unknown>
  const known = Object.keys(values)
    .filter((field) => isKnown(values[field]))
    .map((field) => {
      const how = isFieldStated(answer, field) ? 'stated' : 'implied'
      return `- ${FIELD_LABELS[field] ?? field}: ${JSON.stringify(values[field])} (${how})`
    })
  const pending = missing.map((field) => {
    const how = isKnown(values[field]) ? 'implied, confirm it' : 'unknown'
    return `- ${FIELD_LABELS[field] ?? field} (${how})`
  })
  return `Topic: ${CRITERIA[group].label}. ${CRITERIA[group].description}
Known:
${known.join('\n') || '- nothing yet'}
Missing:
${pending.join('\n') || '- none'}
What they said: ${answer.evidence || '(nothing)'}
Summary so far: ${state.searchSummary || '(none)'}`
}

/** Reference question for a clarification, e.g. `By "listens", do you mean easy to teach, or comes back when called?` */
export const clarifyingReference = (phrase: string, options: string[]): string => {
  const readings = options.length > 1 ? `${options.slice(0, -1).join(', ')}, or ${options.at(-1)}` : (options[0] ?? '')
  return `By "${phrase}", do you mean ${readings}?`
}

const JOINED_TOPICS = /,\s*and\s|\band (do|are|would|is|what|how)\b/i

const isSingleQuestion = (text: string): boolean =>
  text.length > 0 && (text.match(/\?/g) ?? []).length === 1 && !JOINED_TOPICS.test(text)

/** Rewords the reference question to ask only for what is missing; falls back to the reference unchanged. */
export const rewordQuestion = async (
  state: InterviewState,
  group: CriterionGroup,
  reference: string,
  missing: string[],
): Promise<string> => {
  const user = `Reference question:
"""
${reference}
"""

${describeGroup(state, group, missing)}`

  try {
    const { question } = await callStrict(questionSchema, 'ask_question', SYSTEM_PROMPT, user, 256)
    const text = question.trim()
    return isSingleQuestion(text) ? text : reference
  } catch (error) {
    console.error('NewDogFinder: question reword failed', error)
    return reference
  }
}
