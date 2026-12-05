import React, { Fragment } from 'react'

import type { Page } from '@/payload-types'

import { AnimationBlock } from '@/blocks/AnimationBlock/Component'
import { ArchiveBlock } from '@/blocks/ArchiveBlock/Component'
import { LayoutListBlock } from '@/blocks/LayoutList/Component'
import { CallToActionBlock } from '@/blocks/CallToAction/Component'
import { ContentBlock } from '@/blocks/Content/Component'
import { FormBlock } from '@/blocks/Form/Component'
import { MediaBlock } from '@/blocks/MediaBlock/Component'
import { SideTabPanel } from '@/blocks/SideTabPanel/Component'
import { ChatWindow } from '@/blocks/ChatWindow/Component'
import { NewDogFinder } from '@/blocks/NewDogFinder/Component'
import { ContentChat } from '@/blocks/ContentChat/Component'
import { YachtParallax } from '@/blocks/YachtParallax/Component'

const blockComponents = {
  animationBlock: AnimationBlock,
  archive: ArchiveBlock,
  layoutList: LayoutListBlock,
  content: ContentBlock,
  cta: CallToActionBlock,
  formBlock: FormBlock,
  mediaBlock: MediaBlock,
  sideTabPanel: SideTabPanel,
  chatWindow: ChatWindow,
  newDogFinder: NewDogFinder,
  contentChat: ContentChat,
  yachtParallax: YachtParallax,
}

export const RenderBlocks: React.FC<{
  blocks: Page['layout'][0][]
}> = (props) => {
  const { blocks } = props

  const hasBlocks = blocks && Array.isArray(blocks) && blocks.length > 0

  if (hasBlocks) {
    return (
      <Fragment>
        {blocks.map((block, index) => {
          const { id, blockType } = block

          if (blockType && blockType in blockComponents) {
            const Block = blockComponents[blockType]

            if (Block) {
              //@ts-expect-error
              return <Block key={id} {...block} disableInnerContainer />
            }
          }
          return null
        })}
      </Fragment>
    )
  }

  return null
}
