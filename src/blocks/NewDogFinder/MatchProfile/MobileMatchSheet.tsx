'use client'

import React, { useEffect } from 'react'
import { AnimatePresence, motion, useDragControls } from 'framer-motion'
import { IoMdClose } from 'react-icons/io'
import type { BreedRecommendation } from '../interview/types'
import { DogShuffle } from './DogShuffle'
import { RecommendationList } from './RecommendationList'

const DISMISS_OFFSET = 120
const DISMISS_VELOCITY = 600

type MobileMatchSheetProps = {
  recommendations: BreedRecommendation[]
  open: boolean
  onOpenChange: (open: boolean) => void
}

export const MobileMatchSheet: React.FC<MobileMatchSheetProps> = ({
  recommendations,
  open,
  onOpenChange,
}) => {
  const dragControls = useDragControls()
  const hasResults = recommendations.length > 0

  useEffect(() => {
    if (!open) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onOpenChange(false)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, onOpenChange])

  return (
    <>
      <motion.button
        type="button"
        className="ndf-badge"
        initial={{ opacity: 0, scale: 0.8 }}
        animate={{ opacity: 1, scale: 1 }}
        transition={{ duration: 0.3 }}
        onClick={() => hasResults && onOpenChange(true)}
        disabled={!hasResults}
        aria-label={hasResults ? 'Show your dog matches' : 'Building your match profile'}
      >
        <DogShuffle size={34} />
      </motion.button>

      <AnimatePresence>
        {open && hasResults && (
          <>
            <motion.div
              key="backdrop"
              className="ndf-sheet-backdrop"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => onOpenChange(false)}
            />
            <motion.div
              key="sheet"
              className="ndf-sheet"
              role="dialog"
              aria-modal="true"
              aria-label="Your dog matches"
              initial={{ y: '100%' }}
              animate={{ y: 0 }}
              exit={{ y: '100%' }}
              transition={{ type: 'spring', stiffness: 320, damping: 34 }}
              drag="y"
              dragControls={dragControls}
              dragListener={false}
              dragConstraints={{ top: 0, bottom: 0 }}
              dragElastic={{ top: 0, bottom: 0.6 }}
              onDragEnd={(_, info) => {
                if (info.offset.y > DISMISS_OFFSET || info.velocity.y > DISMISS_VELOCITY)
                  onOpenChange(false)
              }}
            >
              <div className="ndf-sheet-grip" onPointerDown={(e) => dragControls.start(e)}>
                <span className="ndf-sheet-handle" />
                <div className="ndf-sheet-head">
                  <span className="ndf-profile-title">Live Match Profile</span>
                  <button
                    type="button"
                    className="ndf-sheet-close"
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={() => onOpenChange(false)}
                    aria-label="Close matches"
                  >
                    <IoMdClose />
                  </button>
                </div>
              </div>
              <div className="ndf-sheet-scroll" data-lenis-prevent>
                <RecommendationList recommendations={recommendations} />
              </div>
            </motion.div>
          </>
        )}
      </AnimatePresence>
    </>
  )
}
