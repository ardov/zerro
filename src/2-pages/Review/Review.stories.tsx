import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import Review from './index'
import { NotFunFact } from './cards/IncomeCard/NotFunFact'

const meta = {
  title: 'App/Review/Year in Review',
  component: Review,
  tags: ['!dev', '!autodocs'],
  parameters: {
    layout: 'fullscreen',
    app: { scenario: 'year-review', route: '/review', globalWidgets: true },
  },
} satisfies Meta<typeof Review>
export default meta
type Story = StoryObj<typeof meta>
type Scope = ReturnType<typeof within>

async function transactionDialog(body: Scope) {
  const dialog = await body.findByRole('dialog', { name: 'Transactions' })
  await waitFor(() => expect(dialog).toBeVisible())
  return within(dialog)
}

async function closeTransactions(body: Scope) {
  await userEvent.keyboard('{Escape}')
  await waitFor(() =>
    expect(body.queryByRole('dialog', { name: 'Transactions' })).toBeNull()
  )
}

async function selectRows(dialog: Scope) {
  const rows = await dialog.findAllByRole('checkbox')
  expect(rows).toHaveLength(2)
  for (const row of rows) await userEvent.click(row)
}

async function bulkEdit(body: Scope, dialog: Scope) {
  await selectRows(dialog)
  await userEvent.click(dialog.getByRole('button', { name: 'Actions' }))
  await userEvent.click(await body.findByRole('menuitem', { name: 'Edit' }))
  return within(await body.findByRole('dialog', { name: 'Edit Transactions' }))
}

async function frequencyCard(canvas: Scope) {
  const rank = await canvas.findByText('Favorite Place #1')
  return within(rank.parentElement!.parentElement!)
}

async function openPayee(canvas: Scope, body: Scope, name: string) {
  const card = await frequencyCard(canvas)
  if (!card.queryByRole('heading', { name }))
    await userEvent.click(card.getByRole('button', { name: 'Next item' }))
  await userEvent.click(card.getByRole('button', { name: new RegExp(name) }))
  return transactionDialog(body)
}

export const ExpenseAndCategoryFilters: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const body = within(canvasElement.ownerDocument.body)
    const year = (await canvas.findByRole('heading', { level: 1 })).textContent
    const expenses = await canvas.findByRole('button', {
      name: /Yearly Expenses/,
    })
    const categories = within(expenses.parentElement!)
    await userEvent.click(expenses)
    let dialog = await transactionDialog(body)
    await dialog.findByText('Lunch groceries')
    expect(dialog.getByRole('button', { name: year! })).toBeVisible()
    expect(dialog.getByRole('combobox', { name: 'Expense' })).toBeVisible()
    expect(dialog.queryByText('Food reimbursement')).toBeNull()
    expect(dialog.queryByText('Previous year purchase')).toBeNull()
    await userEvent.click(
      dialog.getByRole('button', { name: `Remove ${year}` })
    )
    await dialog.findByText('Previous year purchase')
    await closeTransactions(body)

    await userEvent.click(categories.getByRole('button', { name: /^Food / }))
    dialog = await transactionDialog(body)
    await dialog.findByText('Cafe purchase')
    await waitFor(() =>
      expect(dialog.getByText('Lunch groceries')).toBeVisible()
    )
    expect(
      dialog.getByRole('combobox', { name: /Primary category.*Food/ })
    ).toBeVisible()
    expect(dialog.queryByText('Shopping purchase')).toBeNull()
    expect(dialog.queryByText('Food reimbursement')).toBeNull()
    await closeTransactions(body)

    await userEvent.dblClick(canvas.getByRole('button', { name: /^Food \(/ }))
    dialog = await transactionDialog(body)
    await dialog.findByText('Food reimbursement')
    expect(dialog.getByRole('combobox', { name: 'Income' })).toBeVisible()
    expect(
      dialog.getByRole('combobox', { name: /Primary category.*Food/ })
    ).toBeVisible()
    expect(dialog.queryByText('Lunch groceries')).toBeNull()
  },
}

export const ReceiptAndPayeeFilters: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const body = within(canvasElement.ownerDocument.body)
    await userEvent.click(
      await canvas.findByRole('button', { name: /You attached.*1 receipt/i })
    )
    let dialog = await transactionDialog(body)
    await dialog.findByText('Lunch groceries')
    await waitFor(() =>
      expect(dialog.getByRole('button', { name: 'With receipt' })).toBeVisible()
    )
    expect(dialog.queryByText('Dinner groceries')).toBeNull()
    await closeTransactions(body)

    dialog = await openPayee(canvas, body, 'Other shop')
    await dialog.findByText('Cafe purchase')
    expect(dialog.getByText('Shopping purchase')).toBeVisible()
    const filters = within(dialog.getByLabelText('Filter'))
    const payee = filters.getByRole('button', { name: 'Other shop' })
    expect(payee).toBeVisible()
    expect(dialog.queryByText('Other shop in comment')).toBeNull()
    await userEvent.hover(payee)
    await userEvent.click(
      filters.getByRole('button', { name: 'Remove Other shop' })
    )
    await dialog.findByText('Other shop in comment')
  },
}

const checkPayeeRanking =
  (by: 'frequency' | 'outcome'): Story['play'] =>
  async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const body = within(canvasElement.ownerDocument.body)
    const next = (await canvas.findAllByRole('button', { name: 'Next item' }))[
      by === 'outcome' ? 0 : 1
    ]
    const card = within(next.parentElement!.parentElement!.parentElement!)
    const first = card.getByRole('heading', { level: 2 }).textContent!
    await userEvent.click(next)
    const second = card.getByRole('heading', { level: 2 }).textContent!
    expect(second).not.toBe(first)
    await userEvent.click(
      card.getByRole('button', { name: new RegExp(second) })
    )
    const dialog = await transactionDialog(body)
    const form = await bulkEdit(body, dialog)
    await userEvent.click(form.getByRole('combobox', { name: /^Place/ }))
    await userEvent.click(await body.findByRole('option', { name: first }))
    await userEvent.click(form.getByRole('button', { name: 'Apply Changes' }))
    await waitFor(() =>
      expect(
        body.queryByRole('dialog', { name: 'Edit Transactions' })
      ).toBeNull()
    )
    await waitFor(() =>
      expect(dialog.queryAllByRole('checkbox')).toHaveLength(0)
    )
    await closeTransactions(body)
    expect(card.getByRole('heading', { name: first })).toBeVisible()
  }

export const FrequencyAfterBulkChange: Story = {
  play: checkPayeeRanking('frequency'),
}
export const OutcomeAfterBulkChange: Story = {
  play: checkPayeeRanking('outcome'),
}

export const RemovingLastCategory: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const body = within(canvasElement.ownerDocument.body)
    let dialog = await openPayee(canvas, body, 'Lidl')
    const form = await bulkEdit(body, dialog)
    await userEvent.click(form.getByRole('button', { name: 'Remove Food' }))
    await userEvent.click(form.getByRole('button', { name: 'Apply Changes' }))
    await waitFor(() =>
      expect(
        body.queryByRole('dialog', { name: 'Edit Transactions' })
      ).toBeNull()
    )
    await closeTransactions(body)
    await userEvent.click(
      await canvas.findByRole('button', { name: '3 transactions' })
    )
    dialog = await transactionDialog(body)
    await dialog.findByText('Lunch groceries')
    expect(dialog.getByText('Dinner groceries')).toBeVisible()
    expect(dialog.getByText('Other shop in comment')).toBeVisible()
    expect(dialog.getByRole('combobox', { name: 'No Category' })).toBeVisible()
  },
}

export const PurchasesAfterBulkDelete: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const body = within(canvasElement.ownerDocument.body)
    const rank = await canvas.findByText('Purchase of the year #1')
    const card = within(rank.parentElement!.parentElement!)
    for (let i = 0; i < 4; i++)
      await userEvent.click(card.getByRole('button', { name: 'Next item' }))
    expect(card.getByText('Purchase of the year #5')).toBeVisible()
    const dialog = await openPayee(canvas, body, 'Lidl')
    await selectRows(dialog)
    await userEvent.click(
      dialog.getByRole('button', { name: 'Delete Selected' })
    )
    await waitFor(() =>
      expect(dialog.queryAllByRole('checkbox')).toHaveLength(0)
    )
    await closeTransactions(body)
    expect(card.getByText('Purchase of the year #3')).toBeVisible()
  },
}

export const MedianWageByYear: Story = {
  render: () => (
    <>
      <NotFunFact year={2026} income={{ RUB: 783_684 }} />
      <NotFunFact year={2024} income={{ RUB: 783_684 }} />
    </>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const body = within(canvasElement.ownerDocument.body)
    for (const [comparison, wage] of [
      ['100% of the median monthly wage in Russia in 2025', /65\s307/],
      ['116% of the median monthly wage in Russia in 2024', /56\s443/],
    ] as const) {
      const row = await canvas.findByText(comparison, { exact: false })
      await userEvent.click(within(row).getByRole('button'))
      const dialog = await body.findByRole('dialog', {
        name: 'Median wage in Russia',
      })
      expect(dialog).toHaveTextContent(wage)
      expect(
        within(dialog).getByRole('link', { name: /Rosstat/ })
      ).toHaveAttribute('href', expect.stringContaining('rosstat.gov.ru/'))
      await userEvent.keyboard('{Escape}')
      await waitFor(() => expect(dialog).not.toBeInTheDocument())
    }
  },
}
