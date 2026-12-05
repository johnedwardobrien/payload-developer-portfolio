import type { Block } from 'payload'

import { Placeholder } from '../Placeholder/config'

export const NewDogFinder: Block = {
  slug: 'newDogFinder',
  interfaceName: 'NewDogFinder',
  fields: [
    {
      name: 'title',
      type: 'text',
      label: 'Title',
      defaultValue: 'NewDogFinder',
    },
    {
      name: 'helpText',
      type: 'text',
      label: 'Help Text',
    },
    {
      name: 'placeholders',
      type: 'blocks',
      blocks: [Placeholder],
    },
  ],
}
