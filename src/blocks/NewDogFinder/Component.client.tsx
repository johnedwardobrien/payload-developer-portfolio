'use client'

import React, { useState, useRef, useEffect } from 'react'
import { Textarea } from '@/components/ui/textarea'
import { cn } from '@/utilities/ui'
import { IoMdSend } from 'react-icons/io'
import { AnimatePresence, motion } from 'framer-motion'
import { WELCOME_MESSAGE } from './welcome'
import type { BreedRecommendation, InterviewState, MatchProgress } from './interview/types'
import { MatchProfileCard, type MatchPhase } from './MatchProfile/MatchProfileCard'
import { MobileMatchSheet } from './MatchProfile/MobileMatchSheet'

type Message = {
  id: string
  text: string
  role: 'user' | 'assistant'
  timestamp: Date
}

type NewDogFinderClientProps = {
  title?: string | null
  helpText?: string | null
  placeholders?: unknown[] | null
}

const CHAT_ENDPOINT = '/api/chat/new-dog-finder'
const MAX_INPUT_LENGTH = 2000
const MAX_TEXTAREA_HEIGHT = 200
const DESKTOP_QUERY = '(min-width: 1024px)'
const ASIDE_WIDTH = 380
/** Minimum time the card shows the matching state before recommendations replace it. */
const MIN_MATCHING_MS = 2200

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

const useIsDesktop = (): boolean => {
  const [isDesktop, setIsDesktop] = useState(false)

  useEffect(() => {
    const query = window.matchMedia(DESKTOP_QUERY)
    const update = () => setIsDesktop(query.matches)
    update()
    query.addEventListener('change', update)
    return () => query.removeEventListener('change', update)
  }, [])

  return isDesktop
}

const createWelcomeMessage = (): Message => ({
  id: 'welcome',
  text: WELCOME_MESSAGE,
  role: 'assistant',
  timestamp: new Date(),
})

export const NewDogFinderClient: React.FC<NewDogFinderClientProps> = ({
  title,
  helpText,
  placeholders,
}) => {
  const [messages, setMessages] = useState<Message[]>(() => [createWelcomeMessage()])
  const [interviewState, setInterviewState] = useState<InterviewState | null>(null)
  const [inputValue, setInputValue] = useState('')
  const [isLoading, setIsLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [phase, setPhase] = useState<MatchPhase | 'hidden'>('hidden')
  const [progress, setProgress] = useState<MatchProgress | null>(null)
  const [recommendations, setRecommendations] = useState<BreedRecommendation[]>([])
  const [nextIsFinal, setNextIsFinal] = useState(false)
  const [sheetOpen, setSheetOpen] = useState(false)
  const matchingStartedAt = useRef<number | null>(null)
  const isDesktop = useIsDesktop()
  const chatEndRef = useRef<HTMLDivElement>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)

  const heading = title || 'NewDogFinder'
  const placeholder =
    (placeholders as { textInput?: string | null }[] | null | undefined)?.find((p) => p?.textInput)
      ?.textInput ?? 'Type your answer...'
  const hasUserMessages = messages.some((m) => m.role === 'user')
  const canSubmit = inputValue.trim().length > 0 && !isLoading

  useEffect(() => {
    document.body.style.overflow = 'hidden'
    document.documentElement.style.overflow = 'hidden'

    return () => {
      document.body.style.overflow = ''
      document.documentElement.style.overflow = ''
    }
  }, [])

  useEffect(() => {
    if (hasUserMessages) {
      chatEndRef.current?.scrollIntoView({ behavior: 'smooth' })
    }
  }, [messages, isLoading, hasUserMessages])

  useEffect(() => {
    const textarea = textareaRef.current
    if (!textarea) return
    textarea.style.height = 'auto'
    textarea.style.height = `${Math.min(textarea.scrollHeight, MAX_TEXTAREA_HEIGHT)}px`
  }, [inputValue])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    const trimmedValue = inputValue.trim()
    if (!trimmedValue || isLoading) return

    const userMessage: Message = {
      id: Date.now().toString(),
      text: trimmedValue,
      role: 'user',
      timestamp: new Date(),
    }
    const nextMessages = [...messages, userMessage]
    setMessages(nextMessages)
    setInputValue('')
    setIsLoading(true)
    setError(null)

    const startMatching = () => {
      matchingStartedAt.current = Date.now()
      setPhase('matching')
    }
    if (nextIsFinal) startMatching()

    try {
      const response = await fetch(CHAT_ENDPOINT, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          messages: nextMessages.map(({ role, text }) => ({ role, text })),
          state: interviewState,
        }),
      })

      if (!response.ok) {
        throw new Error('Failed to get response')
      }

      const data = await response.json()

      if (data.state) {
        setInterviewState(data.state)
      }
      if (data.progress) {
        setProgress(data.progress)
      }
      setNextIsFinal(Boolean(data.finalQuestion))

      const picks: BreedRecommendation[] = Array.isArray(data.recommendations)
        ? data.recommendations
        : []
      if (picks.length > 0) {
        if (matchingStartedAt.current === null) startMatching()
        await sleep(
          Math.max(0, MIN_MATCHING_MS - (Date.now() - (matchingStartedAt.current ?? Date.now()))),
        )
        matchingStartedAt.current = null
        setRecommendations(picks)
        setPhase('results')
        setSheetOpen(true)
      } else {
        matchingStartedAt.current = null
        setPhase((p) => (p === 'hidden' || p === 'matching' ? 'profiling' : p))
      }

      if (data.response) {
        const assistantMessage: Message = {
          id: (Date.now() + 1).toString(),
          text: data.response,
          role: 'assistant',
          timestamp: new Date(),
        }
        setMessages((prev) => [...prev, assistantMessage])
      }
    } catch (error) {
      console.error('Error fetching NewDogFinder response:', error)
      setError('Failed to get response. Please try again.')
      matchingStartedAt.current = null
      setPhase((p) => (p === 'matching' ? 'profiling' : p))
    } finally {
      setIsLoading(false)
      textareaRef.current?.focus()
    }
  }

  return (
    <div className="new-dog-finder">
      <header className="ndf-header">
        <span className="ndf-header-title">{heading}</span>
        {!isDesktop && phase !== 'hidden' && (
          <MobileMatchSheet
            recommendations={phase === 'results' ? recommendations : []}
            open={sheetOpen}
            onOpenChange={setSheetOpen}
          />
        )}
      </header>

      <div className="ndf-body">
        <div className="ndf-chat">
          <div className="ndf-messages" data-lenis-prevent>
            <div className="ndf-messages-inner">
              {helpText && <p className="ndf-empty-help">{helpText}</p>}
              {messages.map((message) => (
                <motion.div
                  key={message.id}
                  className={cn(
                    'ndf-message',
                    message.role === 'user' ? 'ndf-message-user' : 'ndf-message-assistant',
                  )}
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.2 }}
                >
                  {message.text.split('\n\n').map((paragraph, i) => (
                    <p key={i} className="whitespace-pre-line">
                      {paragraph}
                    </p>
                  ))}
                </motion.div>
              ))}
              {isLoading && (
                <div className="ndf-thinking" aria-label="Claude is thinking">
                  <span />
                  <span />
                  <span />
                </div>
              )}
              <div ref={chatEndRef} />
            </div>
          </div>

          <div className="ndf-input-wrap">
            {error && <p className="ndf-error">{error}</p>}
            <form onSubmit={handleSubmit} className="ndf-input">
              <Textarea
                ref={textareaRef}
                value={inputValue}
                onChange={(e) => {
                  setInputValue(e.target.value)
                  setError(null)
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault()
                    handleSubmit(e as unknown as React.FormEvent)
                  }
                }}
                placeholder={placeholder}
                maxLength={MAX_INPUT_LENGTH}
                rows={1}
                className="ndf-textarea border-0"
                aria-label="Message NewDogFinder"
              />
              <button
                type="submit"
                className="ndf-send"
                disabled={!canSubmit}
                aria-label="Send message"
              >
                <IoMdSend />
              </button>
            </form>
            <p className="ndf-disclaimer">Claude can make mistakes. Check important details.</p>
          </div>
        </div>

        <AnimatePresence>
          {isDesktop && phase !== 'hidden' && (
            <motion.aside
              key="match-profile"
              className="ndf-aside"
              aria-label="Live Match Profile"
              initial={{ width: 0, opacity: 0 }}
              animate={{ width: ASIDE_WIDTH, opacity: 1 }}
              exit={{ width: 0, opacity: 0 }}
              transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1] }}
            >
              <motion.div
                className="ndf-aside-inner"
                style={{ width: ASIDE_WIDTH }}
                initial={{ x: 48 }}
                animate={{ x: 0 }}
                transition={{ duration: 0.6, ease: [0.22, 1, 0.36, 1] }}
              >
                <MatchProfileCard
                  phase={phase}
                  coverage={interviewState?.coverage ?? 0}
                  progress={progress}
                  recommendations={recommendations}
                />
              </motion.div>
            </motion.aside>
          )}
        </AnimatePresence>
      </div>
    </div>
  )
}
