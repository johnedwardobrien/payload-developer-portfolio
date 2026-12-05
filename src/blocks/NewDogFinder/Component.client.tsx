'use client'

import React, { useState, useRef, useEffect } from 'react'
import { Textarea } from '@/components/ui/textarea'
import { cn } from '@/utilities/ui'
import { IoMdSend } from 'react-icons/io'
import { motion } from 'framer-motion'
import { WELCOME_MESSAGE } from './welcome'
import type { InterviewState } from './interview/types'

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
    } finally {
      setIsLoading(false)
      textareaRef.current?.focus()
    }
  }

  return (
    <div className="new-dog-finder">
      <header className="ndf-header">
        <span className="ndf-header-title">{heading}</span>
      </header>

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
  )
}
