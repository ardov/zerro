import type { Meta, StoryObj } from '@storybook/react-vite'
import { GlobeIcon } from '@/6-shared/ui/Icons'
import { Favicon } from './Favicon'

const meta = {
  title: 'UI Kit/Data display/Favicon',
  component: Favicon,
  tags: ['autodocs'],
  parameters: { layout: 'centered' },
  args: { domain: 'github.com', fallback: <GlobeIcon size={20} /> },
} satisfies Meta<typeof Favicon>
export default meta
type Story = StoryObj<typeof meta>

export const Playground: Story = {}
export const Fallback: Story = { args: { domain: undefined } }
