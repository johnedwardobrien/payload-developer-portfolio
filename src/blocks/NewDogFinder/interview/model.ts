import { ChatAnthropic } from '@langchain/anthropic'
import type { z } from 'zod'

/**
 * Runs a forced tool call and returns output validated against `schema`.
 * Strict mode does not support thinking, numeric bounds or many union types; keep schemas to enums, strings and arrays.
 * Large schemas exceed Anthropic's compiled-grammar limit in strict mode and must pass `{ strict: false }`;
 * those are validated with Zod and retried once with the validation error.
 */
export const callStrict = async <S extends z.ZodObject>(
  schema: S,
  name: string,
  system: string,
  user: string,
  maxTokens = 1024,
  { strict = true }: { strict?: boolean } = {},
): Promise<z.infer<S>> => {
  const apiKey = process.env.ANTHROPIC_API_KEY
  const model = process.env.ANTHROPIC_MODEL
  if (!apiKey || !model) throw new Error('ANTHROPIC_API_KEY or ANTHROPIC_MODEL is not set')

  const chat = new ChatAnthropic({ apiKey, model, maxTokens })
  const structured = chat.withStructuredOutput(schema, { name, strict })
  const messages = [
    { role: 'system', content: system },
    { role: 'user', content: user },
  ]

  const first = schema.safeParse(await structured.invoke(messages))
  if (first.success) return first.data
  if (strict) throw first.error

  const retry = await structured.invoke([
    ...messages.slice(0, 1),
    {
      role: 'user',
      content: `${user}\n\nYour previous ${name} call did not match the schema:\n${first.error.message}\nCall ${name} again with valid arguments.`,
    },
  ])
  return schema.parse(retry)
}
