import React from 'react'
import { NewDogFinderClient } from './Component.client'
import './Component.css'

type NewDogFinderProps = {
  title?: string | null
  helpText?: string | null
  placeholders?: unknown[] | null
  id?: string | null
  blockName?: string | null
  blockType: 'newDogFinder'
}

export const NewDogFinder: React.FC<NewDogFinderProps> = (props) => {
  const { title, helpText, placeholders } = props

  return <NewDogFinderClient title={title} helpText={helpText} placeholders={placeholders} />
}
