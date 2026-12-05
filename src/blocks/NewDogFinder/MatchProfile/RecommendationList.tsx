'use client'

import React from 'react'
import Image from 'next/image'
import { motion } from 'framer-motion'
import { Swiper, SwiperSlide } from 'swiper/react'
import { Navigation, Pagination } from 'swiper/modules'
import type { BreedRecommendation } from '../interview/types'
import 'swiper/css'
import 'swiper/css/navigation'
import 'swiper/css/pagination'

const formatLabel = (value: string): string => value.charAt(0).toUpperCase() + value.slice(1)

export const RecommendationList: React.FC<{ recommendations: BreedRecommendation[] }> = ({
  recommendations,
}) => (
  <ol className="ndf-recs">
    {recommendations.map((rec, i) => {
      const chips = [rec.sizeCategory, rec.breedGroup, ...rec.temperament.slice(0, 3)].filter(
        (chip): chip is string => Boolean(chip),
      )
      return (
        <motion.li
          key={rec.breedId}
          className={rec.isAlternative ? 'ndf-rec ndf-rec-alt' : 'ndf-rec'}
          initial={{ opacity: 0, y: 14 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.35, delay: 0.1 + i * 0.12, ease: 'easeOut' }}
        >
          {rec.images.length > 0 && (
            <Swiper
              className="ndf-rec-gallery"
              modules={[Pagination, Navigation]}
              pagination={{ clickable: true }}
              navigation={{ enabled: false }}
              breakpoints={{ 1024: { navigation: { enabled: true } } }}
              nested
            >
              {rec.images.map((image, j) => (
                <SwiperSlide key={image.url}>
                  <div className="ndf-rec-image">
                    <Image
                      src={image.url}
                      alt={`${rec.name}, photo ${j + 1}`}
                      fill
                      sizes="(min-width: 1024px) 470px, 92vw"
                      className="object-cover"
                    />
                  </div>
                </SwiperSlide>
              ))}
            </Swiper>
          )}
          <div className="ndf-rec-body">
            {rec.isAlternative && <p className="ndf-rec-alt-label">Also consider</p>}
            <div className="ndf-rec-head">
              {!rec.isAlternative && <span className="ndf-rec-rank">{i + 1}</span>}
              <h3 className="ndf-rec-name">{rec.name}</h3>
              <span className="ndf-rec-match">{rec.matchPercent}% match</span>
            </div>
            {chips.length > 0 && (
              <ul className="ndf-rec-chips">
                {chips.map((chip) => (
                  <li key={chip}>{formatLabel(chip)}</li>
                ))}
              </ul>
            )}
            <p className="ndf-rec-reason">{rec.reason}</p>
          </div>
        </motion.li>
      )
    })}
  </ol>
)
