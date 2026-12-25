import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { JournalRecoveryNotice } from './JournalRecoveryNotice'
import { PersistenceWarningNotice } from './PersistenceWarningNotice'
import { ErrorMessage } from './ErrorBoundary/ErrorMessage'

const meta = {
  title: 'App/Feedback',
  tags: ['autodocs'],
  parameters: {
    layout: 'fullscreen',
    app: { scenario: 'demo', globalWidgets: true },
  },
} satisfies Meta

export default meta
type Story = StoryObj

export const JournalRecovery: Story = {
  parameters: { app: { scenario: 'recovery', globalWidgets: false } },
  render: () => <JournalRecoveryNotice />,
}

export const JournalRecoveryMobile: Story = {
  ...JournalRecovery,
  globals: { locale: 'ru', viewport: { value: 'iphone13' } },
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body)
    const notice = await body.findByRole('alert')
    const reload = within(notice).getByRole('button', {
      name: 'Перезагрузить данные',
    })
    const diagnostic = within(notice).getByText(/opOutcomeInstrument/)
    await expect(reload.getBoundingClientRect().top).toBeGreaterThanOrEqual(
      diagnostic.getBoundingClientRect().bottom
    )
    await expect(notice.scrollWidth).toBeLessThanOrEqual(notice.clientWidth)
    await expect(notice.getBoundingClientRect().bottom).toBeLessThanOrEqual(
      window.innerHeight
    )
  },
}

export const MissingCategory: Story = {
  parameters: { app: { scenario: 'dictionary-warning', globalWidgets: false } },
  globals: { locale: 'ru', viewport: { value: 'iphone13' } },
  render: () => <JournalRecoveryNotice />,
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body)
    const notice = await body.findByRole('alert')
    await expect(notice).toHaveTextContent('Некоторые категории бюджета')
    await expect(notice.scrollWidth).toBeLessThanOrEqual(notice.clientWidth)
    await userEvent.click(
      within(notice).getByRole('button', { name: 'Закрыть' })
    )
    await waitFor(() =>
      expect(body.queryByRole('alert')).not.toBeInTheDocument()
    )
  },
}

export const PersistenceWarning: Story = {
  parameters: { app: { scenario: 'persistence-warning' } },
  render: () => <PersistenceWarningNotice />,
}

export const ErrorBoundaryMessage: Story = {
  render: () => (
    <ErrorMessage
      message="Cannot replay local commands after the last accepted checkpoint."
      onLogOut={() => undefined}
    />
  ),
}
