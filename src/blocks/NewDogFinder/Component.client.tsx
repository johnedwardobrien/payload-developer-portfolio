'use client'

import React, { useState, useRef, useEffect } from 'react'
import { Textarea } from '@/components/ui/textarea'
import { cn } from '@/utilities/ui'
import { IoMdSend } from 'react-icons/io'
import { motion } from 'framer-motion'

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

export const NewDogFinderClient: React.FC<NewDogFinderClientProps> = ({
  title,
  helpText,
  placeholders,
}) => {
  const [messages, setMessages] = useState<Message[]>([])
  const [inputValue, setInputValue] = useState('')
  const [isLoading, setIsLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const chatEndRef = useRef<HTMLDivElement>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)

  const heading = title || 'NewDogFinder'
  const placeholder =
    (placeholders as { textInput?: string | null }[] | null | undefined)?.find((p) => p?.textInput)
      ?.textInput ?? 'Ask about dog breeds...'
  const hasMessages = messages.length > 0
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
    if (hasMessages) {
      chatEndRef.current?.scrollIntoView({ behavior: 'smooth' })
    }
  }, [messages, isLoading, hasMessages])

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
    setMessages((prev) => [...prev, userMessage])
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
          message: trimmedValue,
        }),
      })

      if (!response.ok) {
        throw new Error('Failed to get response')
      }

      const data = await response.json()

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

  const inputForm = (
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
  )

  return (
    <div className="new-dog-finder">
      <header className="ndf-header">
        <span className="ndf-header-title">{heading}</span>
      </header>

      {hasMessages ? (
        <>
          <div className="ndf-messages" data-lenis-prevent>
            <div className="ndf-messages-inner">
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
                  <p>{message.text}</p>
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
          {inputForm}
        </>
      ) : (
        <div className="ndf-empty">
          <div className="ndf-empty-inner">
            <h1 className="ndf-empty-title">{heading}</h1>
            {helpText && <p className="ndf-empty-help">{helpText}</p>}
            {inputForm}
          </div>
        </div>
      )}
    </div>
  )
}
