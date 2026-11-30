import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fireEvent, userEvent, waitFor, within } from 'storybook/test'
import { setToken } from '@/store/token'
import { useStore } from 'react-redux'
import { useNavigate } from 'react-router-dom'
import { Layout } from '@/1-app/Layout'
import AgentTools from '@/1-app/AgentTools'
import { pageColumns } from '@/1-app/pageColumns'
import TransactionsView from '@/2-pages/Transactions'
import type { AppStore } from '@/store'
import { tripQuery } from '@/zerro-core/support/testing/tripTransactions'

const meta = {
  title: 'App/Transactions/Agent lists',
  parameters: {
    layout: 'fullscreen',
    app: {
      scenario: 'trip-transactions',
      globalWidgets: true,
      route: '/transactions',
    },
    viewport: {
      options: {
        wide: {
          name: 'Desktop',
          styles: { width: '1440px', height: '900px' },
          type: 'desktop',
        },
      },
    },
  },
  globals: { viewport: { value: 'wide' } },
} satisfies Meta
export default meta
type Story = StoryObj

function Harness() {
  const store = useStore() as AppStore
  const navigate = useNavigate()
  function open(empty = false) {
    const date = { kind: 'date', from: '2025-01-01', to: '2026-12-31' }
    const query = {
      clauses: empty
        ? [{ kind: 'expression', rule: { kind: 'ids', ids: [] } }]
        : [
            date,
            ...tripQuery.clauses.map(clause => ({
              ...clause,
              title: 'Trip to Poland',
            })),
          ],
    }
    const found = window.zerroAgent!.callTool('search_transactions', {
      query,
      currency: 'USD',
      limit: 1,
      offset: 2,
    })
    if (!found.ok) throw new Error(found.error.message)
    const row = found.result as {
      queryRef: string
      totals: { netSpending?: number }
    }
    if (!empty && row.totals.netSpending !== 200)
      throw new Error('Incorrect search total')
    const opened = window.zerroAgent!.callTool('open_transaction_list', {
      query: row.queryRef,
      title: 'Trip to Poland',
    })
    if (!opened.ok) throw new Error(opened.error.message)
  }
  function openMonth() {
    const query = {
      clauses: [
        {
          kind: 'activity',
          mode: 'outcome',
          envelopeIds: ['tag#trip'],
          scope: 'self',
          month: '2026-01',
        },
        { kind: 'date', from: '2025-01-01', to: '2026-12-31' },
      ],
    }
    const opened = window.zerroAgent!.callTool('open_transaction_list', {
      query,
      title: 'January trip activity',
    })
    if (!opened.ok) throw new Error(opened.error.message)
  }
  return (
    <>
      <button onClick={openMonth}>January drawer</button>
      <button onClick={() => open()}>Open trip drawer</button>
      <button onClick={() => open(true)}>Empty drawer</button>
      <button
        data-testid="switch-user"
        onClick={() => store.dispatch(setToken('second-replica'))}
      >
        Switch replica
      </button>
      <button data-testid="back" onClick={() => navigate(-1)}>
        Back
      </button>
      <button data-testid="forward" onClick={() => navigate(1)}>
        Forward
      </button>
      <Layout navigation columns={pageColumns.transactions}>
        <AgentTools />
        <TransactionsView />
      </Layout>
    </>
  )
}

export const TripDrawer: Story = {
  render: () => <Harness />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const body = within(canvasElement.ownerDocument.body)
    await userEvent.click(
      canvas.getByRole('button', {
        name: 'Open trip drawer',
      })
    )
    const scope = within(
      await body.findByRole('dialog', { name: 'Trip to Poland' })
    )
    const chip = await scope.findByRole('button', { name: 'Trip to Poland' })
    await scope.findByText('Train tickets')
    await scope.findByText('Trip lunch')
    await scope.findByText('Hotel reservation')
    await scope.findByText('Hotel refund')
    expect(scope.queryByText('Unrelated purchase')).toBeNull()
    await userEvent.click(scope.getByRole('button', { name: 'Summary' }))
    const summary = within(
      await scope.findByRole('region', { name: 'Summary' })
    )
    await summary.findByText(/^4 transactions/)
    await waitFor(() => expect(summary.getByText('Net spending')).toBeVisible())
    expect(summary.getByRole('button', { name: /≈.*200/ })).toBeVisible()
    fireEvent.click(canvas.getByTestId('back'))
    await waitFor(() =>
      expect(scope.queryByRole('region', { name: 'Summary' })).toBeNull()
    )
    await userEvent.click(chip)
    await body.findByText('Any of these')
    await waitFor(() =>
      expect(body.getAllByText(/2025-11-15.*hotel/i)[0]).toBeVisible()
    )
    await userEvent.keyboard('{Escape}')
    const dateChip = scope
      .getAllByRole('button')
      .find(
        button =>
          !button.getAttribute('aria-label')?.includes('Remove') &&
          button.textContent?.includes('2025') &&
          button.textContent.includes('2026')
      )
    expect(dateChip).toBeTruthy()
    await userEvent.click(dateChip!)
    fireEvent.change(await body.findByLabelText('Date From'), {
      target: { value: '2026-01-01' },
    })
    await userEvent.keyboard('{Escape}')
    await waitFor(() =>
      expect(scope.queryByText('Hotel reservation')).toBeNull()
    )
    await userEvent.click(
      scope.getByRole('button', { name: 'Remove Trip to Poland' })
    )
    await scope.findByText('Unrelated purchase')
    expect(scope.queryByText('Hotel reservation')).toBeNull()
    fireEvent.click(canvas.getByTestId('back'))
    await canvas.findByText('Hotel reservation')
    fireEvent.click(canvas.getByTestId('forward'))
    const restored = within(
      await body.findByRole('dialog', { name: 'Trip to Poland' })
    )
    await restored.findByText('Unrelated purchase')
    await waitFor(() =>
      expect(restored.queryByText('Hotel reservation')).toBeNull()
    )
  },
}
export const EmptyDrawer: Story = {
  render: () => <Harness />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(canvas.getByRole('button', { name: 'Empty drawer' }))
    const list = within(
      await within(canvasElement.ownerDocument.body).findByRole('dialog', {
        name: 'Trip to Poland',
      })
    )
    await list.findByRole('button', { name: 'Custom filter' })
    expect(list.queryByText('Train tickets')).toBeNull()
    expect(list.queryByRole('checkbox')).toBeNull()
  },
}

export const AgentActivity: Story = {
  globals: { locale: 'ru' },
  render: () => (
    <Layout navigation columns={pageColumns.transactions}>
      <AgentTools />
      <TransactionsView />
    </Layout>
  ),
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body)
    await waitFor(() => expect(window.zerroAgent).toBeDefined())
    const guide = await fetch('/agent-guide.md')
    expect(guide.ok).toBe(true)
    const text = await guide.text()
    expect(text).toContain('# Browser agent tools')
    const api = window.zerroAgent!
    for (const tool of api.listTools()) expect(text).toContain(tool.name)
    async function robotColor(title: string) {
      const label = await body.findByText(title)
      const icon = label.closest('[role=status]')?.querySelector('.lucide-bot')
      await waitFor(() => expect(icon).toBeVisible())
      return getComputedStyle(icon!).color
    }
    api.callTool('get_accounts', {})
    const neutral = await robotColor('Смотрю счета')
    const purchase = {
      requestId: '4bf5b79d-9b1d-4476-93fa-662f8037a90e',
      entry: { kind: 'expense', account: 'card', amount: 12 },
      date: '2026-02-10',
      comment: 'Bus ticket',
    }
    const receipt = api.callTool('create_transaction', purchase)
    expect(receipt).toMatchObject({
      status: 'staged',
      result: { viewed: false },
    })
    const blue = await robotColor('Добавил операцию')
    expect(blue).not.toBe(neutral)
    expect(api.callTool('create_transaction', purchase)).toMatchObject({
      error: { code: 'already_exists' },
    })
    await body.findByText('Операция с таким идентификатором уже существует.')
    const query = { clauses: [{ kind: 'viewed', value: false }] }
    api.callTool('open_transaction_list', { query, title: 'New transactions' })
    expect(await robotColor('Открываю список операций')).toBe(neutral)
    const drawer = within(
      await body.findByRole('dialog', { name: 'New transactions' })
    )
    await drawer.findByText('Bus ticket')
    expect(api.callTool('search_transactions', { query })).toMatchObject({
      result: {
        items: expect.arrayContaining([
          expect.objectContaining({ comment: 'Bus ticket', viewed: false }),
        ]),
      },
    })
  },
}

export const DisjointActivityMonth: Story = {
  render: () => <Harness />,
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body)
    await waitFor(() => expect(window.zerroAgent).toBeDefined())
    const api = window.zerroAgent!
    const found = api.callTool('search_transactions', {
      query: {
        clauses: [
          {
            kind: 'activity',
            mode: 'outcome',
            scope: 'self',
            envelopeIds: ['tag#trip'],
            month: '2026-01',
          },
          { kind: 'date', from: '2026-02-01', to: '2026-02-28' },
        ],
      },
    })
    expect(found).toMatchObject({ ok: true, result: { total: 0 } })
    if (!found.ok) throw new Error(found.error.message)
    const { queryRef } = found.result as { queryRef: string }
    expect(
      api.callTool('open_transaction_list', {
        query: queryRef,
        title: 'Two periods',
      })
    ).toMatchObject({
      status: 'displayed',
      result: { totals: { count: 0 } },
    })
    const drawer = within(
      await body.findByRole('dialog', { name: 'Two periods' })
    )
    expect(drawer.queryByText('Trip lunch')).toBeNull()
    // Removing only the January envelope filter reveals the actual February purchase.
    await userEvent.click(
      drawer.getByRole('button', { name: /Remove .*Poland/ })
    )
    await drawer.findByText('Trip lunch')
  },
}

export const DrawerActivityMonth: Story = {
  render: () => <Harness />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(
      canvas.getByRole('button', {
        name: 'January drawer',
      })
    )
    const scope = within(
      await within(canvasElement.ownerDocument.body).findByRole('dialog', {
        name: 'January trip activity',
      })
    )
    await scope.findByText('Train tickets')
    expect(scope.queryByText('Trip lunch')).toBeNull()
  },
}
export const RestoredTripDrawer: Story = {
  parameters: {
    app: {
      state: {
        overlays: {
          ours: false,
          scope: 'demo:1',
          screens: {
            'screen:transactionList:trip': {
              title: 'Saved Poland trip',
              view: {
                query: {
                  clauses: [
                    {
                      kind: 'expression',
                      title: 'Saved trip filter',
                      rule: { kind: 'ids', ids: ['train', 'hotel'] },
                    },
                  ],
                },
                search: '',
                checked: ['hotel'],
                topDate: null,
                scrollOffset: null,
                summary: { currency: 'USD' },
              },
            },
          },
        },
      },
    },
  },
  render: () => <Harness />,
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body)
    const dialog = await body.findByRole('dialog', {
      name: 'Saved Poland trip',
    })
    const list = within(dialog)
    await list.findByText('Train tickets')
    await list.findByText('Hotel reservation')
    expect(list.queryByText('Trip lunch')).toBeNull()
    expect(list.getByRole('checkbox', { checked: true })).toBeInTheDocument()
    fireEvent.click(within(canvasElement).getByTestId('switch-user'))
    await waitFor(() =>
      expect(body.queryByText('Saved trip filter')).toBeNull()
    )
    expect(body.queryByRole('dialog', { name: 'Saved Poland trip' })).toBeNull()
  },
}
