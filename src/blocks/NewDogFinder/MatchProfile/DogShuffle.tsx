'use client'

import React, { useEffect, useRef, useState } from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import { cn } from '@/utilities/ui'
import { DOG_ICONS } from './dogIcons'

/** Display time for each dog in a group of three; the third is held before the next group. */
const STEP_MS = [800, 800, 2500] as const

const shuffle = (items: readonly string[], avoidFirst: string | null): string[] => {
  const deck = [...items]
  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[deck[i], deck[j]] = [deck[j]!, deck[i]!]
  }
  if (deck.length > 1 && deck[0] === avoidFirst) [deck[0], deck[1]] = [deck[1]!, deck[0]!]
  return deck
}

type DogShuffleProps = {
  size: number
  className?: string
}

export const DogShuffle: React.FC<DogShuffleProps> = ({ size, className }) => {
  const reduceMotion = useReducedMotion()
  const deckRef = useRef<string[]>([])
  const lastRef = useRef<string | null>(null)

  const nextIcon = (): string => {
    if (deckRef.current.length === 0) deckRef.current = shuffle(DOG_ICONS, lastRef.current)
    const icon = deckRef.current.shift()!
    lastRef.current = icon
    return icon
  }

  const [frame, setFrame] = useState(() => ({ id: 0, step: 0, icon: nextIcon() }))

  useEffect(() => {
    if (reduceMotion) return
    const timer = setTimeout(() => {
      const icon = nextIcon()
      setFrame((f) => ({ id: f.id + 1, step: (f.step + 1) % STEP_MS.length, icon }))
    }, STEP_MS[frame.step])
    return () => clearTimeout(timer)
  }, [frame, reduceMotion])

  return (
    <div className={cn('ndf-dogs', className)} style={{ width: size, height: size }} aria-hidden>
      <AnimatePresence initial={false}>
        <motion.div
          key={frame.id}
          className="ndf-dog"
          style={{ maskImage: `url(${frame.icon})`, WebkitMaskImage: `url(${frame.icon})` }}
          initial={{ opacity: 0, scale: 0.94 }}
          animate={{ opacity: 1, scale: 1 }}
          exit={{ opacity: 0, scale: 1.03 }}
          transition={{ duration: 0.3, ease: 'easeOut' }}
        />
      </AnimatePresence>
    </div>
  )
}
