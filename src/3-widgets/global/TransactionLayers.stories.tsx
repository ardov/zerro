import { useEffect } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fireEvent, userEvent, waitFor, within } from 'storybook/test'
import { useNavigate } from 'react-router-dom'
import {
  transactionScreen,
  useTransactionPreview,
} from './TransactionPreviewDrawer'
import TransactionsView from '@/2-pages/Transactions'
import Budgets from '@/2-pages/Budgets'
import { Layout } from '@/1-app/Layout'
import { pageColumns } from '@/1-app/pageColumns'
import { Button } from '@/6-shared/ui/kit/Button'
import { useTransactionDrawer } from './TransactionListDrawer'
import { useEnvTransactionsDrawer } from './EnvTransactionsDrawer'
import { useAppDispatch, useAppSelector } from '@/store'
import { core } from '@/zerro-core/redux'
import { hydrateReplica } from '@/store/data'
import { makeStoryStore } from 'stories/fixtures/storyStore'

const meta = {
  title: 'App/Transactions/Modal layers',
  parameters: {
    layout: 'fullscreen',
    app: {
      scenario: 'transaction-filters',
      globalWidgets: true,
      route: '/transactions',
    },
    viewport: {
      options: {
        wide: {
          name: 'Wide desktop',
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

function Harness({ budget = false }: { budget?: boolean }) {
  const dispatch = useAppDispatch()
  const lunch = useAppSelector(core.transactions.selectAll).lunch
  const navigate = useNavigate()
  const openPagePreview = useTransactionPreview()
  const pageTransaction = transactionScreen.useValue()
  const openList = useTransactionDrawer()
  const openEnvelope = useEnvTransactionsDrawer()
  return (
    <>
      <button data-testid="back" onClick={() => navigate(-1)}>
        Back
      </button>
      <button data-testid="forward" onClick={() => navigate(1)}>
        Forward
      </button>
      <button
        data-testid="purge-dinner"
        onClick={() =>
          dispatch(core.transactions.removePermanently(['dinner']))
        }
      >
        Apply remote removal
      </button>
      <button
        data-testid="recreate-lunch"
        onClick={() =>
          dispatch(
            core.transactions.recreate({
              ...lunch,
              comment: 'Remote replacement',
            })
          )
        }
      >
        Apply remote recreation
      </button>
      <button
        data-testid="change-lunch-merchant"
        onClick={() =>
          dispatch(core.transactions.update({ id: 'lunch', merchant: 'other' }))
        }
      >
        Apply remote merchant change
      </button>
      <output aria-label="Page transaction">{pageTransaction ?? 'none'}</output>
      <Button onClick={() => openPagePreview('other')}>
        Open page preview
      </Button>
      <Button onClick={() => openList({ title: 'All transactions' })}>
        Open all transactions
      </Button>
      <Button
        onClick={() =>
          openList({
            title: 'Explicit transactions',
            ids: ['lunch', 'dinner', 'unavailable'],
          })
        }
      >
        Open explicit list
      </Button>
      <Button
        onClick={() =>
          openList({
            title: 'Filtered transactions',
            initialQuery: { clauses: [{ kind: 'merchant', ids: ['lidl'] }] },
          })
        }
      >
        Open filtered list
      </Button>
      <Button
        onClick={() =>
          openEnvelope({
            title: 'Envelope transactions',
            envelopeConditions: { id: 'tag#Food', month: '2026-10' },
          })
        }
      >
        Open envelope list
      </Button>
      <Layout
        navigation
        columns={budget ? pageColumns.budget : pageColumns.transactions}
      >
        {budget ? <Budgets /> : <TransactionsView />}
      </Layout>
    </>
  )
}

const checkLayer =
  (envelope: boolean, existing = false): Story['play'] =>
  async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const body = within(canvasElement.ownerDocument.body)
    if (existing) {
      await userEvent.click(
        canvas.getByRole('button', { name: 'Open page preview' })
      )
      expect(canvas.getByLabelText('Page transaction')).toHaveTextContent(
        'other'
      )
      expect(body.queryByRole('dialog', { name: 'Transaction' })).toBeNull()
    }
    await userEvent.click(
      canvas.getByRole('button', {
        name: envelope ? 'Open envelope list' : 'Open filtered list',
      })
    )
    const list = await body.findByRole('dialog', {
      name: envelope ? 'Envelope transactions' : 'Filtered transactions',
    })
    const row = await within(list).findByText('Lunch groceries')
    await userEvent.click(row)
    const detailsRole = window.innerWidth >= 776 ? 'region' : 'dialog'
    const detailsScope = detailsRole === 'region' ? within(list) : body
    const preview = await detailsScope.findByRole(detailsRole, {
      name: 'Transaction',
    })
    await waitFor(() => expect(preview).toBeVisible())
    expect(list).toBeInTheDocument()
    expect(canvas.getByLabelText('Page transaction')).toHaveTextContent(
      existing ? 'other' : 'none'
    )
    // Simulate browser history through the story's MemoryRouter, even while
    // modal focus correctly makes the page controls inaccessible to a user.
    fireEvent.click(canvas.getByTestId('back'))
    await waitFor(() => expect(preview).not.toBeVisible())
    expect(list).toBeVisible()
    fireEvent.click(canvas.getByTestId('forward'))
    const restored = await detailsScope.findByRole(detailsRole, {
      name: 'Transaction',
    })
    await waitFor(() => expect(restored).toBeVisible())
    await waitFor(() =>
      expect(
        (detailsRole === 'region' ? list : restored).contains(
          document.activeElement
        )
      ).toBe(true)
    )
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(restored).not.toBeVisible())
    expect(list).toBeVisible()
    await userEvent.click(within(list).getByText('Dinner groceries'))
    const another = await detailsScope.findByRole(detailsRole, {
      name: 'Transaction',
    })
    await waitFor(() => expect(another).toBeVisible())
    await waitFor(() =>
      expect(
        (detailsRole === 'region' ? list : another).contains(
          document.activeElement
        )
      ).toBe(true)
    )
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(another).not.toBeVisible())
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(list).not.toBeInTheDocument())
    expect(canvas.getByLabelText('Page transaction')).toHaveTextContent(
      existing ? 'other' : 'none'
    )
  }

export const FilteredList: Story = {
  render: () => <Harness />,
  play: checkLayer(false),
}
export const EnvelopeList: Story = {
  render: () => <Harness />,
  play: checkLayer(true),
}

export const EnvelopePeriod: Story = {
  tags: ['check'],
  render: function TwoMonths() {
    const dispatch = useAppDispatch()
    const open = useEnvTransactionsDrawer()
    return (
      <Button
        onClick={() => {
          dispatch(
            core.transactions.update({ id: 'dinner', date: '2026-09-30' })
          )
          dispatch(
            core.transactions.update({
              id: 'other',
              tag: null,
              date: '2026-09-01',
            })
          )
          open({
            title: 'Food activity',
            envelopeConditions: { id: 'tag#Food', month: '2026-10' },
          })
        }}
      >
        Open Food
      </Button>
    )
  },
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body)
    const open = async () => {
      await userEvent.click(
        within(canvasElement).getByRole('button', { name: 'Open Food' })
      )
      return within(await body.findByRole('dialog', { name: 'Food activity' }))
    }
    const list = await open()
    await list.findByText('Lunch groceries')
    expect(list.queryByText('Dinner groceries')).toBeNull()
    await userEvent.click(list.getByRole('button', { name: /^Oct( 2026)?$/ }))
    fireEvent.change(await body.findByLabelText('Date From'), {
      target: { value: '2026-09-01' },
    })
    fireEvent.change(body.getByLabelText('Date To'), {
      target: { value: '2026-09-30' },
    })
    await userEvent.keyboard('{Escape}')
    await list.findByText('Dinner groceries')
    expect(list.queryByText('Lunch groceries')).toBeNull()
    expect(list.queryByText('Lunch elsewhere')).toBeNull()
    await userEvent.click(
      list.getByRole('button', { name: 'Remove Envelope Food' })
    )
    await list.findByText('Lunch elsewhere')
    expect(list.queryByText('Lunch groceries')).toBeNull()
    await userEvent.keyboard('{Escape}')
    await waitFor(() =>
      expect(body.queryByRole('dialog', { name: 'Food activity' })).toBeNull()
    )
    const reopened = await open()
    await userEvent.click(
      reopened.getByRole('button', { name: /^Remove Oct( 2026)?$/ })
    )
    await reopened.findByText('Dinner groceries')
    await waitFor(() =>
      expect(reopened.getByText('Lunch groceries')).toBeVisible()
    )
    expect(reopened.queryByText('Lunch elsewhere')).toBeNull()
  },
}
export const Mobile: Story = {
  ...FilteredList,
  globals: { viewport: { value: 'iphone13' } },
}

export const KeepsPageSelection: Story = {
  render: () => <Harness />,
  play: checkLayer(false, true),
}

export const RecursivePairs: Story = {
  tags: ['check'],
  render: () => <Harness />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const body = within(canvasElement.ownerDocument.body)
    await userEvent.click(canvas.getByText('Lunch groceries'))
    const pageEditor = await canvas.findByRole('region', {
      name: 'Transaction',
    })
    const openCounterparty = async (editor: HTMLElement) => {
      await userEvent.click(
        within(editor).getByRole('button', { name: 'More' })
      )
      await userEvent.click(
        await body.findByRole('menuitem', { name: /^Transactions: Lidl/ })
      )
    }
    await openCounterparty(pageEditor)
    const firstList = await body.findByRole('dialog', { name: 'Lidl' })
    await userEvent.click(
      await within(firstList).findByText('Dinner groceries')
    )
    const firstDetails = await within(firstList).findByRole('region', {
      name: 'Transaction',
    })
    const comment = within(firstDetails).getByRole('textbox', {
      name: 'Comment',
    })
    await userEvent.clear(comment)
    await userEvent.type(comment, 'Dinner saved in first pair')
    await openCounterparty(firstDetails)
    const secondList = await body.findByRole('dialog', { name: 'Lidl' })
    expect(secondList).not.toBe(firstList)
    await userEvent.click(
      await within(secondList).findByText('Lunch groceries')
    )
    const secondDetails = await within(secondList).findByRole('region', {
      name: 'Transaction',
    })
    expect(
      within(secondDetails).getByRole('textbox', { name: 'Comment' })
    ).toHaveValue('Lunch groceries')
    expect(canvas.getByLabelText('Page transaction')).toHaveTextContent('lunch')
    fireEvent.click(canvas.getByTestId('back'))
    await waitFor(() => expect(secondDetails).not.toBeVisible())
    await waitFor(() => expect(secondList).toBeVisible())
    fireEvent.click(canvas.getByTestId('back'))
    await waitFor(() => expect(secondList).not.toBeInTheDocument())
    await waitFor(() => expect(firstDetails).toBeVisible())
    expect(comment).toHaveValue('Dinner saved in first pair')
    await userEvent.click(within(firstList).getByText('Lunch groceries'))
    await waitFor(() =>
      expect(
        within(firstDetails).getByRole('textbox', { name: 'Comment' })
      ).toHaveValue('Lunch groceries')
    )
    fireEvent.click(canvas.getByTestId('back'))
    await waitFor(() => expect(firstDetails).not.toBeVisible())
    await waitFor(() => expect(firstList).toBeVisible())
    fireEvent.click(canvas.getByTestId('back'))
    await waitFor(() => expect(firstList).not.toBeInTheDocument())
    expect(canvas.getByLabelText('Page transaction')).toHaveTextContent('lunch')
    expect(pageEditor).toBeVisible()
  },
}

export const RelatedLists: Story = {
  tags: ['check'],
  render: () => <Harness />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const body = within(canvasElement.ownerDocument.body)
    fireEvent.click(canvas.getByTestId('change-lunch-merchant'))
    await userEvent.click(canvas.getByText('Lunch groceries'))
    const editor = await canvas.findByRole('region', { name: 'Transaction' })
    const openFromMenu = async (name: RegExp) => {
      await userEvent.click(
        within(editor).getByRole('button', { name: 'More' })
      )
      await userEvent.click(await body.findByRole('menuitem', { name }))
    }

    await openFromMenu(/^From the same sync\s*1$/)
    const updated = await body.findByRole('dialog', { name: /^Updated / })
    await within(updated).findByText('Lunch groceries')
    expect(within(updated).queryByText('Dinner groceries')).toBeNull()
    await waitFor(() =>
      expect(within(updated).getByText(/^Modified /)).toBeVisible()
    )
    fireEvent.click(canvas.getByTestId('back'))
    await waitFor(() => expect(updated).not.toBeInTheDocument())

    await openFromMenu(/^Category transactions\s*4$/)
    const category = await body.findByRole('dialog', { name: /Food/ })
    await within(category).findByText('Dinner groceries')
    await within(category).findByText('Lunch groceries')
  },
}

export const FieldContextActions: Story = {
  render: () => <Harness />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const body = within(canvasElement.ownerDocument.body)
    const pageEditor = async () =>
      within(await canvas.findByRole('region', { name: 'Transaction' }))
    const addGroceries = async () => {
      await userEvent.click(
        (await pageEditor()).getByRole('combobox', { name: 'Add category' })
      )
      await userEvent.click(
        await body.findByRole('option', { name: 'Groceries' })
      )
    }
    await userEvent.click(canvas.getByText('Coffee'))
    await addGroceries()
    await userEvent.click(canvas.getByText('Lunch groceries'))
    await addGroceries()
    const editor = await pageEditor()
    const chooseAction = async (
      trigger: HTMLElement,
      name: string,
      index: number
    ) => {
      const { left, top } = trigger.getBoundingClientRect()
      fireEvent.contextMenu(trigger, { clientX: left + 8, clientY: top + 8 })
      const menu = within(await body.findByRole('menu'))
      const item = menu.getByRole('menuitem', { name })
      expect(menu.getAllByRole('menuitem')[index]).toBe(item)
      await userEvent.click(item)
    }
    const close = async (name: string) => {
      const surface = await body.findByRole('dialog', { name })
      await userEvent.keyboard('{Escape}')
      await waitFor(() => expect(surface).not.toBeVisible())
    }
    const chip = () => editor.getByRole('combobox', { name: 'Groceries' })
    await chooseAction(chip(), 'Edit category', 0)
    const category = await body.findByRole('dialog', { name: 'Category' })
    expect(within(category).getByRole('textbox', { name: 'Name' })).toHaveValue(
      'Groceries'
    )
    await userEvent.click(
      within(category).getByRole('button', { name: 'Delete…' })
    )
    const removal = await body.findByRole('dialog', {
      name: 'Delete “Groceries”?',
    })
    await userEvent.click(
      within(removal).getByRole('button', { name: 'Clear selection' })
    )
    await userEvent.click(
      within(removal).getByRole('button', {
        name: '2 transactions with this category',
      })
    )
    const usage = await body.findByRole('dialog', { name: 'Groceries' })
    await userEvent.click(await within(usage).findByText('Lunch groceries'))
    const details = within(
      await within(usage).findByRole('region', { name: 'Transaction' })
    )
    await chooseAction(
      details.getByRole('combobox', { name: 'Food' }),
      'Edit category',
      0
    )
    const nested = await body.findByRole('dialog', { name: 'Category' })
    expect(within(nested).getByRole('textbox', { name: 'Name' })).toHaveValue(
      'Food'
    )
    await close('Category')
    await userEvent.click(
      details.getByRole('button', { name: 'Remove Groceries' })
    )
    const usageList = within(
      within(usage).getByRole('region', { name: 'Groceries' })
    )
    await waitFor(() =>
      expect(usageList.queryByText('Lunch groceries')).toBeNull()
    )
    await userEvent.keyboard('{Escape}')
    await userEvent.click(
      await usageList.findByRole('button', { name: 'Remove Groceries' })
    )
    await usageList.findByText('Dinner groceries')
    await userEvent.click(usageList.getByRole('button', { name: 'Close' }))
    await waitFor(() => expect(usage).not.toBeVisible())
    const returned = await body.findByRole('dialog', {
      name: 'Delete “Groceries”?',
    })
    expect(
      within(returned).getByRole('combobox', { name: /Replace with category/ })
    ).toHaveTextContent('No replacement')
    await close('Delete “Groceries”?')
    await close('Category')
    await addGroceries()
    await chooseAction(chip(), 'Category transactions', 1)
    const groceries = await body.findByRole('dialog', { name: 'Groceries' })
    await within(groceries).findByText('Lunch groceries')
    expect(within(groceries).queryByText('Dinner groceries')).toBeNull()
    await close('Groceries')

    const account = () =>
      editor.getByRole('combobox', { name: /Account HSBC USD/ })
    await chooseAction(account(), 'Edit account', 0)
    const settings = await body.findByRole('dialog', { name: 'Account' })
    expect(within(settings).getByRole('textbox', { name: 'Name' })).toHaveValue(
      'HSBC USD'
    )
    await close('Account')
    await chooseAction(account(), 'Account transactions', 1)
    const accountList = await body.findByRole('dialog', { name: 'HSBC USD' })
    await within(accountList).findByText('Lunch elsewhere')
    await close('HSBC USD')

    await chooseAction(
      editor.getByRole('combobox', { name: 'Place Lidl' }),
      'Transactions: Lidl',
      0
    )
    const place = await body.findByRole('dialog', { name: 'Lidl' })
    await within(place).findByText('Dinner groceries')
    expect(within(place).queryByText('Lunch elsewhere')).toBeNull()
  },
}

/** Clearing the place removes its actions and choosing one brings them back.
 * The field stays the same element, so focus stays on it both times. */
export const PlaceKeepsFocusWhenActionsChange: Story = {
  render: () => <Harness />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const body = within(canvasElement.ownerDocument.body)
    await userEvent.click(canvas.getByText('Coffee'))
    const editor = within(
      await canvas.findByRole('region', { name: 'Transaction' })
    )
    const place = editor.getByRole('combobox', { name: 'Place Legacy café' })

    await userEvent.click(editor.getByRole('button', { name: 'Leave empty' }))
    await waitFor(() => expect(place).toHaveAccessibleName('Place'))
    await waitFor(() => expect(place).toHaveFocus())
    // With no actions the browser keeps its own menu and shortcut.
    expect(fireEvent.contextMenu(place)).toBe(true)
    expect(fireEvent.keyDown(place, { key: 'F10', shiftKey: true })).toBe(true)
    expect(body.queryByRole('menu')).toBeNull()

    await userEvent.keyboard('{Enter}')
    const search = await body.findByRole('combobox', { name: 'Find or create' })
    await userEvent.type(search, 'Lidl')
    await waitFor(() => expect(search).toHaveAttribute('aria-activedescendant'))
    await userEvent.keyboard('{Enter}')
    await waitFor(() => expect(place).toHaveAccessibleName('Place Lidl'))
    await waitFor(() => expect(place).toHaveFocus())

    fireEvent.contextMenu(place)
    const menu = within(await body.findByRole('menu'))
    await waitFor(() =>
      expect(
        menu.getByRole('menuitem', { name: 'Transactions: Lidl' })
      ).toBeVisible()
    )
  },
}

export const DebtorList: Story = {
  tags: ['check'],
  parameters: {
    app: {
      scenario: 'debtor-navigation',
      globalWidgets: true,
      route: '/transactions',
    },
  },
  render: () => <Harness />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const body = within(canvasElement.ownerDocument.body)
    await userEvent.click(canvas.getByText('Alex dollar loan'))
    const editor = await canvas.findByRole('region', { name: 'Transaction' })
    await userEvent.click(within(editor).getByRole('button', { name: 'More' }))
    await userEvent.click(
      await body.findByRole('menuitem', { name: /^Transactions: Alex\s*2$/ })
    )
    const list = await body.findByRole('dialog', { name: 'Alex' })
    await within(list).findByText('Salary')
    expect(within(list).queryByText('Alex euro loan')).toBeNull()
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(list).not.toBeInTheDocument())
    await userEvent.click(canvas.getByText('Alex euro loan'))
    fireEvent.contextMenu(
      await within(editor).findByRole('combobox', {
        name: 'Who owes, or is owed Alex',
      })
    )
    await userEvent.click(
      await body.findByRole('menuitem', { name: 'Search for “Alex”' })
    )
    const search = within(
      await body.findByRole('dialog', { name: 'Search for “Alex”' })
    )
    await search.findByText('Alex euro loan')
    await waitFor(() => expect(search.getByText('Salary')).toBeVisible())
    expect(search.queryByText('Bob loan')).toBeNull()
  },
}

export const PageSummary: Story = {
  tags: ['check'],
  render: () => <Harness />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(canvas.getByRole('button', { name: 'Summary' }))
    const summary = await canvas.findByRole('region', { name: 'Summary' })
    await within(summary).findByText(/^4 transactions/)
    await userEvent.click(
      canvas.getByRole('button', { name: 'Search transactions' })
    )
    await userEvent.type(
      canvas.getByRole('combobox', { name: 'Search transactions' }),
      'Coffee'
    )
    await within(summary).findByText('1 transaction')
    await userEvent.keyboard('{Escape}')
    await within(summary).findByText('4 transactions')
    await userEvent.click(within(summary).getByText('Lidl'))
    await within(summary).findByText(/^2 transactions/)
    expect(within(summary).getByText('Expenses by category')).toBeVisible()
    expect(within(summary).getByText('Expenses by day')).toBeVisible()
    await userEvent.click(canvas.getByText('Lunch groceries'))
    const editor = await canvas.findByRole('region', { name: 'Transaction' })
    await userEvent.click(within(editor).getByRole('button', { name: 'Close' }))
    await within(
      await canvas.findByRole('region', { name: 'Summary' })
    ).findByText(/^2 transactions/)
  },
}

export const SummaryKeepsChoices: Story = {
  tags: ['check'],
  parameters: {
    app: { scenario: 'demo', globalWidgets: true, route: '/transactions' },
  },
  render: () => <Harness />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(canvas.getByRole('button', { name: 'Summary' }))
    const summary = await canvas.findByRole('region', { name: 'Summary' })
    await userEvent.click(
      await within(summary).findByRole('button', { name: 'category' })
    )
    await within(summary).findByRole('button', { name: 'place' })
    const step = within(summary).getByRole('button', { name: 'year' })
    await userEvent.click(step)
    await within(summary).findByRole('button', { name: 'month' })

    await userEvent.click(canvas.getAllByText('Groceries')[0])
    const editor = await canvas.findByRole('region', { name: 'Transaction' })
    await userEvent.click(within(editor).getByRole('button', { name: 'Close' }))
    const back = await canvas.findByRole('region', { name: 'Summary' })
    await within(back).findByRole('button', { name: 'place' })
    expect(within(back).getByRole('button', { name: 'month' })).toBeVisible()
  },
}

export const SummaryFilterOnPhone: Story = {
  tags: ['check'],
  globals: { viewport: { value: 'iphone13' } },
  render: () => <Harness />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const body = within(canvasElement.ownerDocument.body)
    await userEvent.click(canvas.getByRole('button', { name: 'Summary' }))
    const summary = await body.findByRole('dialog', { name: 'Summary' })
    await within(summary).findByText('4 transactions')
    await userEvent.click(
      within(summary).getByRole('button', { name: 'Search transactions' })
    )
    await userEvent.type(
      within(summary).getByRole('combobox', { name: 'Search transactions' }),
      'Coffee'
    )
    await within(summary).findByText('1 transaction')
    await userEvent.keyboard('{Escape}')
    await within(summary).findByText('4 transactions')
    await userEvent.click(within(summary).getByText('Lidl'))
    await within(summary).findByText('2 transactions')
    await userEvent.click(
      within(summary).getByRole('button', { name: /^Remove\s+Lidl$/ })
    )
    await within(summary).findByText('4 transactions')
  },
}

export const ListSummary: Story = {
  tags: ['check'],
  render: () => <Harness />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const body = within(canvasElement.ownerDocument.body)
    await userEvent.click(
      canvas.getByRole('button', { name: 'Open filtered list' })
    )
    const list = await body.findByRole('dialog', {
      name: 'Filtered transactions',
    })
    await userEvent.click(within(list).getByRole('button', { name: 'Summary' }))
    const summary = await within(list).findByRole('region', {
      name: 'Summary',
    })
    await within(summary).findByText(/^2 transactions/)
    await userEvent.click(
      within(list).getByRole('button', { name: 'Add filter' })
    )
    await userEvent.type(
      within(list).getByRole('combobox', { name: 'Search transactions' }),
      'lunch'
    )
    await within(summary).findByText('1 transaction')
    await userEvent.keyboard('{Escape}')
    await within(summary).findByText('2 transactions')
    await userEvent.click(within(list).getByText('Lunch groceries'))
    await within(list).findByRole('region', { name: 'Transaction' })
    fireEvent.click(canvas.getByTestId('back'))
    await waitFor(() =>
      expect(
        within(list).queryByRole('region', { name: 'Transaction' })
      ).toBeNull()
    )
  },
}

export const RecreationBeforeChild: Story = {
  tags: ['check'],
  render: () => <Harness />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const body = within(canvasElement.ownerDocument.body)
    await userEvent.click(
      canvas.getByRole('button', { name: 'Open filtered list' })
    )
    const firstList = await body.findByRole('dialog', {
      name: 'Filtered transactions',
    })
    await userEvent.click(await within(firstList).findByText('Lunch groceries'))
    const details = await within(firstList).findByRole('region', {
      name: 'Transaction',
    })
    const time = within(details).getByLabelText('Time')
    await userEvent.click(time)
    fireEvent.change(time, { target: { value: '13:37' } })
    await userEvent.click(within(details).getByRole('button', { name: 'More' }))
    await userEvent.click(
      await body.findByRole('menuitem', { name: /^Transactions: Lidl/ })
    )
    const childList = await body.findByRole('dialog', { name: 'Lidl' })
    await within(childList).findByText('Lunch groceries')
    fireEvent.click(canvas.getByTestId('back'))
    await waitFor(() => expect(childList).not.toBeInTheDocument())
    expect(within(details).getByLabelText('Time')).toHaveValue('13:37')
    expect(
      within(details).getByRole('textbox', { name: 'Comment' })
    ).toHaveValue('Lunch groceries')
    fireEvent.click(canvas.getByTestId('back'))
    await waitFor(() =>
      expect(
        within(firstList).queryByRole('region', { name: 'Transaction' })
      ).toBeNull()
    )
    expect(firstList).toBeVisible()
  },
}

export const IdenticalRowsDiscardPreviousDraft: Story = {
  tags: ['check'],
  render: () => <Harness />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const body = within(canvasElement.ownerDocument.body)
    await userEvent.click(
      canvas.getByRole('button', { name: 'Open filtered list' })
    )
    const list = await body.findByRole('dialog', {
      name: 'Filtered transactions',
    })
    const otherRow = await within(list).findByText('Dinner groceries')
    await userEvent.click(within(list).getByText('Lunch groceries'))
    const details = await within(list).findByRole('region', {
      name: 'Transaction',
    })
    const comment = within(details).getByRole('textbox', { name: 'Comment' })
    await userEvent.clear(comment)
    await userEvent.type(comment, 'Dinner groceries')
    await userEvent.tab()
    // The two saved operations now have identical editable fields. An invalid
    // draft still belongs to its own operation, independently of those fields.
    await userEvent.click(
      within(details).getByRole('combobox', { name: 'Transaction type' })
    )
    await userEvent.click(await body.findByRole('option', { name: 'Lent' }))
    expect(
      within(details).getByRole('combobox', { name: 'Transaction type' })
    ).toHaveTextContent('Lent')
    await userEvent.click(otherRow)
    await waitFor(() =>
      expect(
        within(details).getByRole('combobox', { name: 'Transaction type' })
      ).toHaveTextContent('Expense')
    )
  },
}

export const SwitchingRowsResetsLocalEdits: Story = {
  name: 'Switching rows resets local edits',
  tags: ['check'],
  render: () => <Harness />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const body = within(canvasElement.ownerDocument.body)
    await userEvent.click(
      canvas.getByRole('button', { name: 'Open filtered list' })
    )
    const list = await body.findByRole('dialog', {
      name: 'Filtered transactions',
    })
    await userEvent.click(await within(list).findByText('Lunch groceries'))
    const details = await within(list).findByRole('region', {
      name: 'Transaction',
    })
    const amount = within(details).getByRole('textbox', { name: 'Amount' })
    await userEvent.clear(amount)
    await userEvent.type(amount, '6+6')
    const date = within(details).getByLabelText('Date')
    await userEvent.click(date)
    fireEvent.change(date, { target: { value: '' } })
    await userEvent.click(within(list).getByText('Dinner groceries'))
    await waitFor(() =>
      expect(
        within(details).getByRole('textbox', { name: 'Comment' })
      ).toHaveValue('Dinner groceries')
    )
    expect(within(details).getByLabelText('Date')).toHaveValue('2026-10-09')
    const nextAmount = within(details).getByRole('textbox', { name: 'Amount' })
    await userEvent.click(nextAmount)
    await userEvent.keyboard('{Control>}z{/Control}')
    // Equal amounts must not make the previous operation's local expression
    // or Undo history part of the new operation's editing session.
    expect(nextAmount).toHaveValue('12')
  },
}

export const BulkEditPlaceInList: Story = {
  tags: ['!dev', '!autodocs'],
  parameters: { app: { browserHistory: true } },
  beforeEach: () => {
    const state = window.history.state
    return () => window.history.replaceState(state, '')
  },
  render: () => <Harness />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const body = within(canvasElement.ownerDocument.body)
    await userEvent.click(
      canvas.getByRole('button', { name: 'Open explicit list' })
    )
    const list = within(
      await body.findByRole('dialog', { name: 'Explicit transactions' })
    )
    await list.findByText('Lunch groceries')
    for (const checkbox of list.getAllByRole('checkbox'))
      await userEvent.click(checkbox)
    await list.findByRole('button', { name: 'Remove Selected 2 transactions' })
    await userEvent.click(list.getByRole('button', { name: 'Actions' }))
    await userEvent.click(await body.findByRole('menuitem', { name: 'Edit' }))
    const form = await body.findByRole('dialog', { name: 'Edit Transactions' })
    await waitFor(() =>
      expect(form.contains(form.ownerDocument.activeElement)).toBe(true)
    )
    const edit = within(form)
    const place = edit.getByRole('combobox', { name: 'Place Lidl' })
    place.focus()
    await userEvent.keyboard('{Enter}')
    await userEvent.type(
      await body.findByRole('combobox', { name: 'Find or create' }),
      'Other shop'
    )
    const option = await body.findByRole('option', { name: 'Other shop' })
    const pickerClosed = new Promise<void>(resolve => {
      canvasElement.ownerDocument.defaultView!.addEventListener(
        'popstate',
        () => resolve(),
        { once: true }
      )
    })
    await userEvent.click(option)
    await pickerClosed
    await waitFor(() => expect(place).toHaveTextContent('Other shop'))
    await userEvent.click(edit.getByRole('button', { name: 'Apply Changes' }))
    await waitFor(() => expect(form).not.toBeVisible())
    await waitFor(() => expect(list.getAllByText('Other shop')).toHaveLength(2))
    await waitFor(() =>
      expect(list.queryByRole('button', { name: 'Actions' })).toBeNull()
    )
    await userEvent.keyboard('{Escape}')
    await waitFor(() =>
      expect(
        body.queryByRole('dialog', { name: 'Explicit transactions' })
      ).toBeNull()
    )
  },
}

export const MissingSelectedRows: Story = {
  tags: ['check'],
  render: () => <Harness />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const body = within(canvasElement.ownerDocument.body)
    await userEvent.click(
      canvas.getByRole('button', { name: 'Open explicit list' })
    )
    const list = await body.findByRole('dialog', {
      name: 'Explicit transactions',
    })
    await within(list).findByText('Lunch groceries')
    for (const checkbox of within(list).getAllByRole('checkbox'))
      await userEvent.click(checkbox)
    await waitFor(() =>
      expect(
        within(list).getByRole('button', {
          name: 'Remove Selected 2 transactions',
        })
      ).toBeVisible()
    )
    fireEvent.click(canvas.getByTestId('purge-dinner'))
    await waitFor(() =>
      expect(within(list).queryByText('Dinner groceries')).toBeNull()
    )
    expect(within(list).getByText('Lunch groceries')).toBeVisible()
    await waitFor(() =>
      expect(
        within(list).getByRole('button', {
          name: 'Remove Selected 1 transaction',
        })
      ).toBeVisible()
    )
  },
}

export const RapidRowsUseOneDetailsStep: Story = {
  tags: ['check'],
  render: () => <Harness />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const body = within(canvasElement.ownerDocument.body)
    await userEvent.click(
      canvas.getByRole('button', { name: 'Open filtered list' })
    )
    const list = await body.findByRole('dialog', {
      name: 'Filtered transactions',
    })
    const lunch = await within(list).findByText('Lunch groceries')
    const dinner = within(list).getByText('Dinner groceries')
    fireEvent.click(lunch)
    fireEvent.click(dinner)
    const details = await within(list).findByRole('region', {
      name: 'Transaction',
    })
    await waitFor(() =>
      expect(
        within(details).getByRole('textbox', { name: 'Comment' })
      ).toHaveValue('Dinner groceries')
    )
    fireEvent.click(canvas.getByTestId('back'))
    await waitFor(() =>
      expect(
        within(list).queryByRole('region', { name: 'Transaction' })
      ).toBeNull()
    )
    expect(list).toBeVisible()
  },
}

// These values enter a new MemoryRouter and OverlayHost. No live owner/cache
// from an earlier opening participates in the restoration.
const mixedStack = {
  overlays: {
    screens: {
      transaction: 'other',

      'screen:transactionList:envelope': {
        title: 'Restored envelope',
        initialQuery: {
          clauses: [
            {
              kind: 'activity',
              envelopeIds: ['tag#Food'],
              scope: 'tree',
              mode: 'envelope',
              month: '2026-10',
            },
          ],
        },
      },
      'screen:transactionDetails:lower': {
        ownerListId: 'screen:transactionList:envelope',
        content: { kind: 'transaction', id: 'lunch' },
      },
      'screen:transactionList:merchant': {
        title: 'Restored merchant',
        initialQuery: { clauses: [{ kind: 'merchant', ids: ['lidl'] }] },
      },
      'screen:transactionDetails:upper': {
        ownerListId: 'screen:transactionList:merchant',
        content: { kind: 'transaction', id: 'dinner' },
      },
    },
    ours: false,
  },
}

export const RestoredMixedStack: Story = {
  tags: ['check'],
  parameters: { app: { state: mixedStack } },
  render: () => <Harness />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const baseTransaction =
      canvas.getByLabelText('Page transaction').textContent
    const document = canvasElement.ownerDocument
    const body = within(document.body)
    const list = await body.findByRole('dialog', {
      name: 'Restored merchant',
      hidden: true,
    })
    const wide = window.innerWidth >= 776
    const editor = await (wide ? within(list) : body).findByRole(
      wide ? 'region' : 'dialog',
      { name: 'Transaction' }
    )
    await waitFor(() => expect(editor).toBeVisible())
    await waitFor(() =>
      expect(
        (wide ? list : editor).contains(document.activeElement),
        `Initial focus: ${document.activeElement?.getAttribute('aria-label')}`
      ).toBe(true)
    )
    const comment = within(editor).getByRole('textbox', { name: 'Comment' })
    await waitFor(() => {
      const rect = comment.getBoundingClientRect()
      expect(
        document.elementFromPoint(
          rect.x + rect.width / 2,
          rect.y + rect.height / 2
        )
      ).toBe(comment)
    })
    await userEvent.clear(comment)
    await userEvent.type(comment, 'Restored top is interactive')
    await userEvent.tab()
    expect(comment).toHaveValue('Restored top is interactive')
    if (wide) {
      await userEvent.click(within(list).getByText('Lunch groceries'))
      await waitFor(() =>
        expect(
          within(editor).getByRole('textbox', { name: 'Comment' })
        ).toHaveValue('Lunch groceries')
      )
    }
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(editor).not.toBeVisible())
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(list).not.toBeInTheDocument())
    const lower = await body.findByRole('dialog', {
      name: 'Restored envelope',
      hidden: true,
    })
    const lowerEditor = await (wide ? within(lower) : body).findByRole(
      wide ? 'region' : 'dialog',
      { name: 'Transaction' }
    )
    await waitFor(() => expect(lowerEditor).toBeVisible())
    await waitFor(() =>
      expect(
        (wide ? lower : lowerEditor).contains(document.activeElement),
        `Uncovered focus: ${document.activeElement?.getAttribute('aria-label')}`
      ).toBe(true)
    )
    expect(
      within(lowerEditor).getByRole('textbox', { name: 'Comment' })
    ).toHaveValue('Lunch groceries')
    expect(canvas.getByLabelText('Page transaction')).toHaveTextContent(
      baseTransaction!
    )
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(lowerEditor).not.toBeVisible())
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(lower).not.toBeInTheDocument())
    expect(canvas.getByLabelText('Page transaction')).toHaveTextContent(
      baseTransaction!
    )
  },
}

export const RestoredMixedStackMobile: Story = {
  ...RestoredMixedStack,
  globals: { viewport: { value: 'iphone13' } },
}

export const CoveredTransactionDisappears: Story = {
  tags: ['check'],
  render: () => <Harness />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const body = within(canvasElement.ownerDocument.body)
    await userEvent.click(canvas.getByText('Lunch groceries'))
    const editor = await canvas.findByRole('region', { name: 'Transaction' })
    await userEvent.click(within(editor).getByRole('button', { name: 'More' }))
    await userEvent.click(
      await body.findByRole('menuitem', { name: /^Transactions: Lidl/ })
    )
    const list = await body.findByRole('dialog', { name: 'Lidl' })
    await within(list).findByText('Lunch groceries')
    // External Core recreation purges the original id without asking its
    // navigation owner to follow the replacement.
    fireEvent.click(canvas.getByTestId('recreate-lunch'))
    await waitFor(() =>
      expect(canvas.getByLabelText('Page transaction')).toHaveTextContent(
        'none'
      )
    )
    expect(list).toBeVisible()
    expect(within(list).queryByText('Lunch groceries')).toBeNull()
    await userEvent.click(await within(list).findByText('Remote replacement'))
    const childEditor = await within(list).findByRole('region', {
      name: 'Transaction',
    })
    expect(
      within(childEditor).getByRole('textbox', { name: 'Comment' })
    ).toHaveValue('Remote replacement')
    fireEvent.click(canvas.getByTestId('back'))
    await waitFor(() => expect(childEditor).not.toBeVisible())
    expect(list).toBeVisible()
    fireEvent.click(canvas.getByTestId('back'))
    await waitFor(() => expect(list).not.toBeInTheDocument())
    expect(canvas.getByLabelText('Page transaction')).toHaveTextContent('none')
    expect(body.queryByRole('dialog', { name: 'Transaction' })).toBeNull()
  },
}

export const RestoredEnvelopeEntry: Story = {
  tags: ['check'],
  parameters: {
    app: {
      state: {
        overlays: {
          screens: {
            envelopeTransactions: {
              title: 'Saved envelope',
              envelopeConditions: { id: 'tag#Food', month: '2026-10' },
            },
          },
          ours: false,
        },
      },
    },
  },
  render: () => <Harness />,
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body)
    const list = await body.findByRole('dialog', { name: 'Saved envelope' })
    await within(list).findByText('Lunch groceries')
    const checkbox = within(list).getAllByRole('checkbox')[0]
    await userEvent.click(checkbox)
    await waitFor(() =>
      expect(checkbox).toHaveAttribute('aria-checked', 'true')
    )
    expect(
      within(list).getByRole('button', { name: 'Envelope Food' })
    ).toBeVisible()
    expect(
      within(list).getByRole('button', { name: /^Oct( 2026)?$/ })
    ).toBeVisible()
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(list).not.toBeInTheDocument())
  },
}

export const RestoredLegacyModalEntry: Story = {
  tags: ['check'],
  parameters: {
    app: {
      state: {
        overlays: {
          screens: {
            envelopeTransactions: {
              title: 'Saved envelope',
              envelopeConditions: { id: 'tag#Food', month: '2026-10' },
            },
            modalTransaction: 'lunch',
          },
          ours: false,
        },
      },
    },
  },
  render: () => <Harness />,
  play: async ({ canvasElement }) => {
    const document = canvasElement.ownerDocument
    const body = within(document.body)
    const editor = await body.findByRole('dialog', { name: 'Transaction' })
    const expectPointerTarget = async (element: HTMLElement) => {
      await waitFor(() => {
        const rect = element.getBoundingClientRect()
        const hit = document.elementFromPoint(
          rect.x + rect.width / 2,
          rect.y + rect.height / 2
        )
        expect(
          element.contains(hit),
          `${element.getAttribute('aria-label') ?? element.textContent} blocked by ${hit?.outerHTML.slice(0, 500)}`
        ).toBe(true)
      })
    }
    const more = within(editor).getByRole('button', { name: 'More' })
    await expectPointerTarget(more)
    await userEvent.click(more)
    const action = await body.findByRole('menuitem', {
      name: /^Transactions: Lidl/,
    })
    await expectPointerTarget(action)
    await userEvent.click(action)
    const child = await body.findByRole('dialog', { name: 'Lidl' })
    const row = await within(child).findByText('Dinner groceries')
    await expectPointerTarget(row)
    await userEvent.click(row)
    const childDetails = await within(child).findByRole('region', {
      name: 'Transaction',
    })
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(childDetails).not.toBeVisible())
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(child).not.toBeInTheDocument())
    await expectPointerTarget(more)
    await userEvent.click(
      within(editor).getAllByRole('button', { name: 'Close' })[0]
    )
    await waitFor(() => expect(editor).not.toBeInTheDocument())
    const list = await body.findByRole('dialog', { name: 'Saved envelope' })
    await expectPointerTarget(within(list).getByText('Lunch groceries'))
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(list).not.toBeInTheDocument())
  },
}

export const RestoredBudgetStackMobile: Story = {
  ...RestoredMixedStackMobile,
  parameters: {
    app: {
      route: '/budget',
      state: {
        overlays: {
          ...mixedStack.overlays,
          screens: {
            envelope: 'tag#Food',
            ...Object.fromEntries(
              Object.entries(mixedStack.overlays.screens).filter(
                ([key]) => key !== 'transaction'
              )
            ),
          },
        },
      },
    },
  },
  render: () => <Harness budget />,
  play: async context => {
    await RestoredMixedStack.play!(context)
    const body = within(context.canvasElement.ownerDocument.body)
    const envelope = await body.findByRole('dialog', { name: 'Category' })
    await waitFor(() => expect(envelope).toBeVisible())
    await waitFor(() =>
      expect(envelope.contains(document.activeElement)).toBe(true)
    )
  },
}

function DelayedReplica() {
  const dispatch = useAppDispatch()
  useEffect(() => {
    const timer = setTimeout(() => {
      const base = makeStoryStore('transaction-filters').getState().data.current
      dispatch(hydrateReplica({ rootUserId: 1, base, outbox: [] }))
    }, 400)
    return () => clearTimeout(timer)
  }, [dispatch])
  return null
}

export const RestoredCategoryDuringReplicaLoad: Story = {
  parameters: {
    app: {
      scenario: 'empty',
      state: {
        overlays: {
          screens: {
            transactionList: { title: 'Saved list' },
            transactionDetails: {
              ownerListId: 'transactionList',
              content: { kind: 'transaction', id: 'lunch' },
            },
            envelopeEdit: 'tag#Food',
          },
        },
      },
    },
  },
  render: () => <DelayedReplica />,
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body)
    const category = await body.findByRole('dialog', { name: 'Category' })
    expect(within(category).getByRole('textbox', { name: 'Name' })).toHaveValue(
      'Food'
    )
    await userEvent.keyboard('{Escape}')
    const list = await body.findByRole('dialog', { name: 'Saved list' })
    const transaction = await within(list).findByRole('region', {
      name: 'Transaction',
    })
    expect(
      within(transaction).getByRole('textbox', { name: 'Comment' })
    ).toHaveValue('Lunch groceries')
  },
}

export const RestoredMissingTransaction: Story = {
  tags: ['check'],
  parameters: {
    app: {
      state: {
        overlays: {
          ...mixedStack.overlays,
          screens: {
            ...mixedStack.overlays.screens,
            transaction: 'unavailable',
          },
        },
      },
    },
  },
  render: () => <Harness />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const body = within(canvasElement.ownerDocument.body)
    await waitFor(() =>
      expect(canvas.getByLabelText('Page transaction')).toHaveTextContent(
        'none'
      )
    )
    const list = await body.findByRole('dialog', { name: 'Restored merchant' })
    const editor = await within(list).findByRole('region', {
      name: 'Transaction',
    })
    expect(
      within(editor).getByRole('textbox', { name: 'Comment' })
    ).toHaveValue('Dinner groceries')
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(editor).not.toBeVisible())
    expect(list).toBeVisible()
  },
}

export const ExplicitListCloseRestoresOpener: Story = {
  tags: ['check'],
  render: () => <Harness />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const body = within(canvasElement.ownerDocument.body)
    await userEvent.click(canvas.getByText('Lunch groceries'))
    const editor = await canvas.findByRole('region', { name: 'Transaction' })
    const opener = within(editor).getByRole('button', { name: 'More' })
    await userEvent.click(opener)
    await userEvent.click(
      await body.findByRole('menuitem', { name: /^Transactions: Lidl/ })
    )
    const list = await body.findByRole('dialog', { name: 'Lidl' })
    await userEvent.click(
      within(within(list).getByRole('region', { name: 'Lidl' })).getByRole(
        'button',
        { name: 'Close' }
      )
    )
    await waitFor(() => expect(list).not.toBeInTheDocument())
    await waitFor(() => expect(opener).toHaveFocus())
  },
}

export const MissingDetailsOpenerRestoresListFocus: Story = {
  tags: ['check'],
  render: () => <Harness />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const body = within(canvasElement.ownerDocument.body)
    await userEvent.click(
      canvas.getByRole('button', { name: 'Open filtered list' })
    )
    const list = await body.findByRole('dialog', {
      name: 'Filtered transactions',
    })
    const row = await within(list).findByText('Lunch groceries')
    const checkbox = within(list).getAllByRole('checkbox').at(-1)!
    await userEvent.click(checkbox)
    expect(checkbox).toHaveFocus()
    await userEvent.click(row)
    const editor = await within(list).findByRole('region', {
      name: 'Transaction',
    })
    fireEvent.click(canvas.getByTestId('change-lunch-merchant'))
    await waitFor(() => expect(row).not.toBeInTheDocument())
    expect(checkbox).not.toBeInTheDocument()
    const comment = within(editor).getByRole('textbox', { name: 'Comment' })
    await userEvent.click(comment)
    expect(comment).toHaveValue('Lunch groceries')
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(editor).not.toBeVisible())
    await waitFor(() =>
      expect(
        within(list)
          .getByRole('region', { name: 'Filtered transactions' })
          .contains(document.activeElement)
      ).toBe(true)
    )
  },
}
