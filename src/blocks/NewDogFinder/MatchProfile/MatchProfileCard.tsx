'use client'

import React, { useEffect, useState } from 'react'
import { AnimatePresence, motion, useSpring, useTransform } from 'framer-motion'
import type { BreedRecommendation, MatchProgress } from '../interview/types'
import { DogShuffle } from './DogShuffle'
import { RecommendationList } from './RecommendationList'

export type MatchPhase = 'profiling' | 'matching' | 'results'

/** Time for the bar to fill to 100% before the matching text replaces it. */
const BAR_FILL_MS = 900

const PROGRESS_LINES = [
  'Sniffing out breeds that fit your lifestyle...',
  'Checking who plays nicely with your schedule...',
  'Counting wagging tails...',
  'Fluffing up the shortlist...',
  'Asking the good boys and girls a few questions...',
  'Measuring cuddle potential...',
  'Following a very promising scent...',
  'Lining up the top contenders for belly rubs...',
]

const pickLines = (count: number): string[] => {
  const deck = [...PROGRESS_LINES]
  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[deck[i], deck[j]] = [deck[j]!, deck[i]!]
  }
  return deck.slice(0, count)
}

const AnimatedNumber: React.FC<{ value: number }> = ({ value }) => {
  const spring = useSpring(0, { stiffness: 70, damping: 20 })
  const display = useTransform(spring, (v) => Math.round(v).toLocaleString())

  useEffect(() => {
    spring.set(value)
  }, [spring, value])

  return <motion.span>{display}</motion.span>
}

type MatchProfileCardProps = {
  phase: MatchPhase
  coverage: number
  progress: MatchProgress | null
  recommendations: BreedRecommendation[]
}

export const MatchProfileCard: React.FC<MatchProfileCardProps> = ({
  phase,
  coverage,
  progress,
  recommendations,
}) => {
  const [barFilled, setBarFilled] = useState(false)
  const [lines] = useState(() => pickLines(3))

  useEffect(() => {
    if (phase !== 'matching') {
      setBarFilled(false)
      return
    }
    const timer = setTimeout(() => setBarFilled(true), BAR_FILL_MS)
    return () => clearTimeout(timer)
  }, [phase])

  const percent = phase === 'profiling' ? Math.min(100, Math.max(0, coverage)) : 100
  const stage = percent < 34 ? 0 : percent < 67 ? 1 : 2

  return (
    <div className="ndf-profile">
      <p className="ndf-profile-title">Live Match Profile</p>

      <AnimatePresence initial={false}>
        {phase !== 'results' && (
          <motion.div
            key="status"
            className="ndf-profile-status"
            exit={{ opacity: 0, height: 0, flexGrow: 0 }}
            transition={{ duration: 0.35, ease: 'easeInOut' }}
          >
            <DogShuffle size={160} className="ndf-profile-dogs" />

            <AnimatePresence mode="wait" initial={false}>
              {phase === 'profiling' || !barFilled ? (
                <motion.div
                  key="progress"
                  className="ndf-progress"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.3 }}
                >
                  {progress && (
                    <p className="ndf-progress-total">
                      Searching <AnimatedNumber value={progress.totalBreeds} /> breeds
                    </p>
                  )}
                  <div className="ndf-progress-label">
                    <span>Criteria coverage</span>
                    <span>{Math.round(percent)}%</span>
                  </div>
                  <div
                    className="ndf-progress-track"
                    role="progressbar"
                    aria-label="Criteria coverage"
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={Math.round(percent)}
                  >
                    <motion.div
                      className="ndf-progress-fill"
                      initial={{ width: '0%' }}
                      animate={{ width: `${percent}%` }}
                      transition={{ type: 'spring', stiffness: 60, damping: 18 }}
                    />
                  </div>
                  {progress && (
                    <p className="ndf-progress-filtered" aria-live="polite">
                      Narrowed to{' '}
                      <strong>
                        <AnimatedNumber value={progress.matchingBreeds} />
                      </strong>{' '}
                      of {progress.totalBreeds.toLocaleString()} breeds
                    </p>
                  )}
                  <AnimatePresence mode="wait" initial={false}>
                    <motion.p
                      key={stage}
                      className="ndf-progress-notes"
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      exit={{ opacity: 0 }}
                      transition={{ duration: 0.3 }}
                    >
                      {lines[stage]}
                    </motion.p>
                  </AnimatePresence>
                </motion.div>
              ) : (
                <motion.p
                  key="matching"
                  className="ndf-matching"
                  aria-live="polite"
                  initial={{ opacity: 0, y: 4 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.4 }}
                >
                  Matching and preparing your dog recommendations...
                </motion.p>
              )}
            </AnimatePresence>
          </motion.div>
        )}
      </AnimatePresence>

      {phase === 'results' && (
        <motion.div
          className="ndf-profile-results"
          data-lenis-prevent
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 0.3, delay: 0.2 }}
        >
          <RecommendationList recommendations={recommendations} />
        </motion.div>
      )}
    </div>
  )
}
