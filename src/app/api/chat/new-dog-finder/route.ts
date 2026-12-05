import { NextRequest, NextResponse } from 'next/server'
import { ChatAnthropic } from '@langchain/anthropic'
import { HumanMessage, SystemMessage } from '@langchain/core/messages'

const SYSTEM_PROMPT = `You are NewDogFinder, a friendly and knowledgeable assistant that helps people find the right dog breed.
Answer questions about dog breeds, temperament, size, energy, grooming, health, and suitability for different lifestyles.
Be concise and practical. If a question is unrelated to dogs, politely steer the conversation back to finding a dog.`

/**
 * NewDogFinder Chat API Route - POST endpoint
 *
 * Single-turn Claude response. Requires: message
 */
export async function POST(request: NextRequest): Promise<NextResponse> {
  const apiKey = process.env.ANTHROPIC_API_KEY
  const model = process.env.ANTHROPIC_MODEL

  if (!apiKey || !model) {
    return NextResponse.json(
      { error: 'Server is missing ANTHROPIC_API_KEY or ANTHROPIC_MODEL' },
      { status: 500 },
    )
  }

  const body = await request.json().catch(() => null)
  const message = typeof body?.message === 'string' ? body.message.trim() : ''

  if (!message) {
    return NextResponse.json({ error: 'Missing required parameter: message' }, { status: 400 })
  }

  const chatModel = new ChatAnthropic({
    apiKey,
    model,
    maxTokens: 1024,
  })

  try {
    const chatResponse = await chatModel.invoke([
      new SystemMessage(SYSTEM_PROMPT),
      new HumanMessage(message),
    ])

    return NextResponse.json({ response: chatResponse.text }, { status: 200 })
  } catch (error) {
    console.error('NewDogFinder chat error:', error)
    return NextResponse.json({ error: 'Failed to get response from Claude' }, { status: 500 })
  }
}
