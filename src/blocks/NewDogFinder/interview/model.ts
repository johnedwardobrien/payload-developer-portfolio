import { ChatAnthropic } from '@langchain/anthropic'
import type { z } from 'zod'

/**
 * Runs a forced strict tool call so the output always matches `schema`.
 * Strict mode does not support thinking, numeric bounds or many union types; keep schemas to enums, strings and arrays.
 */
export const callStrict = async <S extends z.ZodObject>(
  schema: S,
  name: string,
  system: string,
  user: string,
  maxTokens = 1024,
): Promise<z.infer<S>> => {
  const apiKey = process.env.ANTHROPIC_API_KEY
  const model = process.env.ANTHROPIC_MODEL
  if (!apiKey || !model) throw new Error('ANTHROPIC_API_KEY or ANTHROPIC_MODEL is not set')

  const chat = new ChatAnthropic({ apiKey, model, maxTokens })
  const structured = chat.withStructuredOutput(schema, { name, strict: true })
  const result = await structured.invoke([
    { role: 'system', content: system },
    { role: 'user', content: user },
  ])
  return schema.parse(result)
}
