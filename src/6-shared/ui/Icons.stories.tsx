import type { Meta, StoryObj } from '@storybook/react-vite'
import type { ReactNode } from 'react'
import { expect } from 'storybook/test'
import * as Icons from './Icons'
import type { TIconProps } from './Icons'

const meta = {
  title: 'Foundations/Icons',
  parameters: { layout: 'padded' },
} satisfies Meta

export default meta
type Story = StoryObj<typeof meta>

const entries = Object.entries(Icons).filter(([name]) =>
  name.endsWith('Icon')
) as [string, (props: TIconProps) => ReactNode][]

export const Showcase: Story = {
  tags: ['!test'],
  render: () => (
    <div className="grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-4">
      {entries.map(([name, Icon]) => (
        <div
          key={name}
          className="flex flex-col items-center gap-2 rounded-lg py-3"
        >
          <div className="flex items-end gap-3">
            <Icon size={16} />
            <Icon />
            <Icon size={24} />
          </div>
          <span className="text-caption text-ui-secondary">
            {name.replace(/Icon$/, '')}
          </span>
        </div>
      ))}
    </div>
  ),
}

export const StrokeAtDifferentSizes: Story = {
  render: () => (
    <div className="flex items-center gap-4">
      <Icons.CloseIcon size={16} />
      <Icons.CloseIcon />
      <Icons.CloseIcon size={24} />
      <Icons.CloseIcon className="size-10" />
    </div>
  ),
  play: ({ canvasElement }) => {
    const icons = [...canvasElement.querySelectorAll('svg')]
    expect(icons.map(icon => icon.getBoundingClientRect().width)).toEqual([
      16, 20, 24, 40,
    ])
    for (const icon of icons) {
      const path = getComputedStyle(icon.querySelector('path')!)
      expect(path.strokeWidth).toBe('1.5px')
      expect(path.vectorEffect).toBe('non-scaling-stroke')
    }
  },
}
