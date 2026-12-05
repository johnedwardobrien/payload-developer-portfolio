import { ChatAnthropic } from '@langchain/anthropic'
import type { AIMessage } from '@langchain/core/messages'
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
  const structured = chat.withStructuredOutput(schema, { name, strict, includeRaw: true })
  const messages = [
    { role: 'system', content: system },
    { role: 'user', content: user },
  ]

  // includeRaw returns parse failures instead of throwing, so the Zod error can be fed back to the model.
  const attempt = async (input: typeof messages) => {
    const { raw } = await structured.invoke(input)
    const call = (raw as AIMessage).tool_calls?.find((c) => c.name === name)
    if (!call) return { success: false as const, message: `No ${name} tool call was made.` }
    const result = schema.safeParse(call.args)
    return result.success
      ? { success: true as const, data: result.data as z.infer<S> }
      : { success: false as const, message: result.error.message }
  }

  const first = await attempt(messages)
  if (first.success) return first.data
  if (strict) throw new Error(`${name} output did not match the schema: ${first.message}`)

  const retry = await attempt([
    ...messages.slice(0, 1),
    {
      role: 'user',
      content: `${user}\n\nYour previous ${name} call did not match the schema:\n${first.message}\nCall ${name} again with valid arguments.`,
    },
  ])
  if (retry.success) return retry.data
  throw new Error(`${name} output did not match the schema after retry: ${retry.message}`)
}
