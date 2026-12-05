import { NextRequest, NextResponse } from 'next/server'
import { extractCriteria, mergeCriteria, nextClarifications } from '@/blocks/NewDogFinder/interview/extract'
import { clarifyingReference, rewordQuestion } from '@/blocks/NewDogFinder/interview/phrase'
import { planTurn, remainingQuestions } from '@/blocks/NewDogFinder/interview/planner'
import { countMatches, recommendBreeds } from '@/blocks/NewDogFinder/interview/recommend'
import { pickQuestion } from '@/blocks/NewDogFinder/interview/respond'
import { parseInterviewState } from '@/blocks/NewDogFinder/interview/types'

const MAX_MESSAGES = 30
const MAX_MESSAGE_LENGTH = 2000

type ChatMessage = { role: 'user' | 'assistant'; text: string }

const parseMessages = (value: unknown): ChatMessage[] | null => {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_MESSAGES) return null

  const messages: ChatMessage[] = []
  for (const item of value) {
    const role = item?.role
    const text = typeof item?.text === 'string' ? item.text.trim() : ''
    if ((role !== 'user' && role !== 'assistant') || !text || text.length > MAX_MESSAGE_LENGTH) {
      return null
    }
    messages.push({ role, text })
  }
  return messages
}

/**
 * NewDogFinder Chat API Route - POST endpoint
 *
 * One interview turn: parse the latest answer into criteria, update coverage, then either ask
 * the next ranked question or return 3 ranked breeds. Requires: messages (ending with a user message). Optional: state
 */
export async function POST(request: NextRequest): Promise<NextResponse> {
  const missing = ['ANTHROPIC_API_KEY', 'ANTHROPIC_MODEL', 'DATABASE_URL', 'VOYAGE_API_KEY'].filter(
    (key) => !process.env[key],
  )
  if (missing.length > 0) {
    return NextResponse.json({ error: `Server is missing ${missing.join(', ')}` }, { status: 500 })
  }

  const body = await request.json().catch(() => null)
  const messages = parseMessages(body?.messages)

  if (!messages) {
    return NextResponse.json({ error: 'Invalid or missing parameter: messages' }, { status: 400 })
  }

  const userMessage = messages.at(-1)
  if (userMessage?.role !== 'user') {
    return NextResponse.json({ error: 'Last message must be from the user' }, { status: 400 })
  }
  const lastAssistant = messages.at(-2)?.role === 'assistant' ? messages.at(-2)!.text : null

  try {
    const current = parseInterviewState(body?.state)
    const extracted = await extractCriteria(current, userMessage.text, lastAssistant)
    const criteria = mergeCriteria(current.criteria, extracted.updates)
    const { state, action } = planTurn({
      ...current,
      criteria,
      pendingClarifications: nextClarifications(criteria, extracted.ambiguities),
      searchSummary: extracted.searchSummary.trim().slice(0, 1000) || current.searchSummary,
    })

    const progress = countMatches(state.criteria).catch((error) => {
      console.error('NewDogFinder: match count failed', error)
      return null
    })

    if (action.type !== 'recommend') {
      const said = messages.filter((m) => m.role === 'user').map((m) => m.text)
      const question =
        action.type === 'ask'
          ? pickQuestion(state, action.group, action.fields, said)
          : rewordQuestion(state, action.group, clarifyingReference(action.phrase, action.options), [], said)
      const [response, matchProgress] = await Promise.all([question, progress])
      return NextResponse.json(
        { response, state, progress: matchProgress, finalQuestion: remainingQuestions(state) === 0 },
        { status: 200 },
      )
    }

    const [{ message, picks, recommendations }, matchProgress] = await Promise.all([recommendBreeds(state), progress])
    return NextResponse.json(
      {
        response: message,
        state: { ...state, recommendations: picks },
        progress: matchProgress,
        finalQuestion: false,
        recommendations,
      },
      { status: 200 },
    )
  } catch (error) {
    console.error('NewDogFinder chat error:', error)
    return NextResponse.json({ error: 'Failed to get response from Claude' }, { status: 500 })
  }
}
