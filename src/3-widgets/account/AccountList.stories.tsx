import type { Meta, StoryObj } from '@storybook/react-vite'
import AccountList from './AccountList'
import { useEditAccount } from './accountEditScreen'
import { toISODate } from '@/6-shared/helpers/date'
import Accounts from '@/2-pages/Accounts'
import { DebtorList } from '@/3-widgets/DebtorList'
import { expect, fireEvent, userEvent, waitFor, within } from 'storybook/test'
import { Account } from './AccountList/components'
import { makeAccount } from '@/zerro-core/support/testing/zenmoneyTestData'
import { useAppSelector } from '@/store'
import { core } from '@/zerro-core/redux'

const meta = {
  title: 'App/Accounts',
  component: AccountList,
  tags: ['autodocs'],
  parameters: {
    layout: 'centered',
    app: { scenario: 'demo', globalWidgets: true, route: '/accounts' },
  },
} satisfies Meta<typeof AccountList>

export default meta
type Story = StoryObj

export const BankMarks: Story = {
  render: () => (
    <div className="w-80">
      {[
        { id: 'known', title: 'Bank account', company: 12574 },
        { id: 'missing', title: 'Unknown bank', company: -1 },
        { id: 'cash', title: 'Cash', company: 12574, type: 'cash' },
        {
          id: 'archived',
          title: 'Archived account with a very long name that should fade',
          company: null,
          archive: true,
          balance: -1234.56,
        },
      ].map(account => (
        <Account
          key={account.id}
          account={{
            ...makeAccount({ type: 'checking', ...account }),
            fxCode: 'USD',
            inBudget: true,
            startBalanceReal: 0,
          }}
        />
      ))}
    </div>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const bank = canvas.getByRole('button', { name: /Bank account/ })
    await waitFor(
      () =>
        expect(bank.querySelector('img')?.naturalWidth ?? 0).toBeGreaterThan(0),
      { timeout: 10000 }
    )
    const image = bank.querySelector('img')!
    expect(image.getBoundingClientRect().width).toBe(20)
    expect(image.getBoundingClientRect().height).toBe(20)
    const archived = canvas.getByRole('button', { name: /Archived account/ })
    expect(archived.scrollWidth).toBeLessThanOrEqual(archived.clientWidth)
    const label = within(archived).getByTitle(
      'Archived account with a very long name that should fade'
    )
    await waitFor(() => expect(label).toHaveAttribute('data-overflow'))
    expect(getComputedStyle(label).textDecorationLine).toBe('line-through')
    expect(archived.getBoundingClientRect().height).toBe(40)
    for (const name of [/Unknown bank/, /Cash/]) {
      const row = canvas.getByRole('button', { name })
      expect(row.querySelector('img')).toBeNull()
      expect(row.querySelector('svg')).toHaveAttribute('aria-hidden', 'true')
      expect(row.getBoundingClientRect().height).toBe(
        bank.getBoundingClientRect().height
      )
    }
  },
}

export const AccountListWithDebtors: Story = {
  render: () => (
    <div className="w-[320px] p-4">
      <AccountList />
      <DebtorList />
    </div>
  ),
}

export const NarrowViewport: Story = {
  globals: { viewport: { value: 'iphone13' } },
  render: () => (
    <div className="w-full max-w-[320px] p-2">
      <AccountList />
    </div>
  ),
}

export const DebtorTransactions: Story = {
  parameters: { app: { scenario: 'debtor-navigation' } },
  render: () => (
    <div className="w-80">
      <DebtorList />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const body = within(canvasElement.ownerDocument.body)
    const dollars = canvas.getByRole('button', { name: /Alex.*\$/ })
    dollars.focus()
    await userEvent.keyboard('{Enter}')
    const dialog = await body.findByRole('dialog', { name: 'Alex · USD' })
    await within(dialog).findByText('Alex dollar loan')
    await within(dialog).findByText('Alex dollar repayment')
    expect(within(dialog).queryByText('Alex euro loan')).toBeNull()
    expect(within(dialog).queryByText('Bob loan')).toBeNull()
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(dialog).not.toBeInTheDocument())
    await waitFor(() => expect(dollars).toHaveFocus())
    await userEvent.click(canvas.getByRole('button', { name: /Alex.*€/ }))
    const euros = await body.findByRole('dialog', { name: 'Alex · EUR' })
    await within(euros).findByText('Alex euro loan')
    expect(within(euros).queryByText('Alex dollar loan')).toBeNull()
    expect(within(euros).queryByText('Alex dollar repayment')).toBeNull()
  },
}

export const DebtorTransactionsMobile: Story = {
  ...DebtorTransactions,
  globals: { viewport: { value: 'iphone13' } },
}

const replacementComment = 'Opening adjustment with another category'

function AdjustmentHarness() {
  const openAccount = useEditAccount()
  const transactions = useAppSelector(core.transactions.selectAll)
  const tags = useAppSelector(core.tags.selectPopulated)
  const savedCategories = Object.values(transactions)
    .filter(transaction => transaction.comment === replacementComment)
    .map(transaction => transaction.tag?.map(id => tags[id]?.name))

  return (
    <>
      <button type="button" onClick={() => openAccount('HSBC USD')}>
        Edit test account
      </button>
      <output aria-label="Saved transaction categories">
        {JSON.stringify(savedCategories)}
      </output>
    </>
  )
}

export const AdjustmentWithAnotherCategory: Story = {
  render: () => <AdjustmentHarness />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const body = within(canvasElement.ownerDocument.body)
    await userEvent.click(
      canvas.getByRole('button', { name: 'Edit test account' })
    )
    const form = within(await body.findByRole('dialog', { name: 'Account' }))
    const opening = form.getByRole('textbox', { name: 'Opening balance' })
    await userEvent.clear(opening)
    await userEvent.type(opening, '100')
    await userEvent.tab()
    const balance = () =>
      Number(
        form
          .getByRole<HTMLInputElement>('textbox', { name: 'Current balance' })
          .value.replace(/\s/g, '')
          .replace(',', '.')
      )
    const balanceBefore = balance()
    await userEvent.click(
      form.getByRole('button', { name: /Create an adjustment for/ })
    )
    const dialog = await body.findByRole('dialog', { name: 'New transaction' })
    const adjustment = within(dialog)
    await userEvent.click(
      adjustment.getByRole('combobox', { name: 'Adjustment' })
    )
    await userEvent.type(
      await body.findByRole('combobox', { name: 'Select category' }),
      'Groceries'
    )
    await userEvent.click(
      await body.findByRole('option', { name: 'Groceries' })
    )
    await userEvent.type(
      adjustment.getByRole('textbox', { name: 'Comment' }),
      replacementComment
    )
    await userEvent.dblClick(
      adjustment.getByRole('button', { name: 'Create transaction' })
    )
    await waitFor(() => expect(dialog).not.toBeInTheDocument())
    expect(
      canvas.getByLabelText('Saved transaction categories')
    ).toHaveTextContent('[["Groceries"]]')
    expect(form.getByRole('textbox', { name: 'Opening balance' })).toHaveValue(
      '100'
    )
    expect(balance()).toBeCloseTo(balanceBefore + 100, 4)
  },
}

export const AccountInteractions: Story = {
  render: () => (
    <div className="w-80">
      <AccountList />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const body = within(canvasElement.ownerDocument.body)
    const row = canvas.getByRole('button', { name: /HSBC USD/ })
    row.focus()
    await userEvent.keyboard('{Enter}')
    const dialog = await body.findByRole('dialog', { name: 'HSBC USD' })
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(dialog).not.toBeInTheDocument())
    await waitFor(() => expect(row).toHaveFocus())
    fireEvent.contextMenu(row, { clientX: 150, clientY: 100 })
    const menu = await body.findByRole('menu')
    await userEvent.click(
      within(menu).getByRole('menuitem', { name: 'Edit account' })
    )
    const form = within(await body.findByRole('dialog', { name: 'Account' }))
    expect(form.getByRole('textbox', { name: 'Name' })).toHaveValue('HSBC USD')
    const current = form.getByRole('textbox', {
      name: 'Current balance',
    }) as HTMLInputElement
    const opening = form.getByRole('textbox', {
      name: 'Opening balance',
    }) as HTMLInputElement
    const numberOf = (input: HTMLInputElement) =>
      Number(input.value.replace(/\s/g, '').replace(',', '.'))
    const original = numberOf(current)
    const base = numberOf(opening)
    await userEvent.clear(opening)
    await userEvent.type(opening, String(base + 10))
    expect(numberOf(current)).toBeCloseTo(original + 10, 4)
    const delta = -20.004
    await userEvent.clear(current)
    await userEvent.type(current, (original + delta).toFixed(3))
    expect(numberOf(opening)).toBeCloseTo(base + delta, 4)
    const create = form.getByRole('button', {
      name: /Create an adjustment for/,
    })
    const label = form.getByText('Opening balance', {
      selector: '[data-field-focus="control"]',
    })
    expect(create.getBoundingClientRect().left).toBeCloseTo(
      label.getBoundingClientRect().left +
        parseFloat(getComputedStyle(label).paddingLeft),
      0
    )
    expect(create.getBoundingClientRect().top).toBeGreaterThan(
      opening.getBoundingClientRect().bottom
    )
    await userEvent.click(create)
    const newTransaction = () =>
      body.findByRole('dialog', { name: 'New transaction' })
    const first = await newTransaction()
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(first).not.toBeInTheDocument())
    expect(numberOf(opening)).toBeCloseTo(base + delta, 4)
    await userEvent.click(create)
    const adjustment = within(await newTransaction())
    expect(adjustment.getByLabelText('Date')).toHaveValue(toISODate(Date.now()))
    expect(
      adjustment.getByRole('combobox', { name: /Account/ })
    ).toHaveTextContent('HSBC USD')
    await waitFor(() =>
      expect(adjustment.getByText('Adjustment')).toBeVisible()
    )
    expect(adjustment.getByRole('textbox', { name: 'Amount' })).toHaveValue(
      new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 4 }).format(
        Math.abs(base + delta)
      )
    )
    await userEvent.type(
      adjustment.getByRole('textbox', { name: 'Comment' }),
      'Opening adjustment'
    )
    await userEvent.click(
      adjustment.getByRole('button', { name: 'Create transaction' })
    )
    await waitFor(() => expect(numberOf(opening)).toBe(0))
    expect(numberOf(current)).toBeCloseTo(original + delta, 4)
    const correction = form.getByRole('combobox', {
      name: /When balances differ/,
    })
    await userEvent.click(correction)
    await userEvent.click(
      await body.findByRole('option', {
        name: 'Update balance without a transaction',
      })
    )
    await waitFor(() =>
      expect(form.getByRole('status')).toHaveTextContent(
        'opening balance and the entire balance history'
      )
    )
    await userEvent.click(correction)
    await userEvent.click(
      await body.findByRole('option', { name: 'Ask every time' })
    )
    await waitFor(() => expect(form.queryByRole('status')).toBeNull())
    await userEvent.click(form.getByRole('button', { name: 'Archive' }))
    const archived = within(
      await body.findByRole('dialog', { name: 'Archived account' })
    )
    await userEvent.click(
      archived.getByRole('button', { name: 'Restore from archive' })
    )
    await userEvent.click(form.getByRole('button', { name: 'Delete…' }))
    const confirm = await body.findByRole('alertdialog')
    await userEvent.click(
      within(confirm).getByRole('button', { name: 'Cancel' })
    )
    const budget = form.getByRole('switch', {
      name: 'Include in total balance',
    })
    if (budget.getAttribute('aria-checked') === 'true')
      await userEvent.click(budget)
    await expect(budget).not.toBeChecked()
    const name = form.getByRole('textbox', { name: 'Name' })
    await userEvent.type(name, ' 📍')
    await userEvent.tab()
    await expect(budget).not.toBeChecked()
    await userEvent.click(budget)
    await expect(budget).toBeChecked()
    await userEvent.click(budget)
    await expect(budget).not.toBeChecked()
    await expect(name).toHaveValue('HSBC USD 📍')
    await userEvent.click(form.getByRole('button', { name: 'Close' }))
    await waitFor(() => expect(body.queryByRole('dialog')).toBeNull())

    const pinned = canvas.getByRole('button', { name: /HSBC USD.*📍/ })
    fireEvent.contextMenu(pinned, { clientX: 150, clientY: 100 })
    await userEvent.click(
      await body.findByRole('menuitem', { name: 'Exclude from balance' })
    )
    const unpin = await body.findByRole('dialog', {
      name: 'Exclude this account from the budget?',
    })
    await userEvent.click(within(unpin).getByRole('button', { name: 'OK' }))
    const unpinned = await waitFor(() => {
      const account = canvas.getByRole('button', { name: /HSBC USD/ })
      expect(account).not.toHaveTextContent('📍')
      return account
    })
    await waitFor(() => expect(unpin).not.toBeInTheDocument())
    fireEvent.contextMenu(unpinned, { clientX: 150, clientY: 100 })
    await body.findByRole('menuitem', { name: 'Include in balance' })
  },
}

function SettingsTrigger() {
  const edit = useEditAccount()
  return <button onClick={() => edit('HSBC USD')}>Open settings</button>
}

export const CompactAccountFields: Story = {
  render: () => <SettingsTrigger />,
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body)
    await userEvent.click(
      within(canvasElement).getByRole('button', { name: 'Open settings' })
    )
    const form = within(await body.findByRole('dialog', { name: 'Account' }))
    const surface = (el: HTMLElement) =>
      el.closest('[data-field-control]')!.parentElement!.getBoundingClientRect()
    const name = surface(form.getByRole('textbox', { name: 'Name' }))
    const currency = surface(form.getByRole('combobox', { name: /Currency/ }))
    const type = form.getByRole('combobox', { name: /Account type/ })
    const bank = form.getByRole('combobox', { name: /Bank HSBC/ })
    expect(currency.top).toBeCloseTo(name.top, 0)
    expect(currency.width).toBeLessThan(name.width)
    const amounts = ['Current balance', 'Credit limit', 'Opening balance'].map(
      label => {
        const control = form.getByRole('textbox', { name: label })
        const row = control.closest('[data-field-control]')!.parentElement!
        const caption = within(row).getByText(label, {
          selector: '[data-field-focus="control"]',
        })
        const currency = within(row).getByText('$')
        expect(getComputedStyle(control).textAlign).toBe('right')
        expect(caption.getBoundingClientRect().right).toBeLessThan(
          control.getBoundingClientRect().left + 1
        )
        expect(control.getBoundingClientRect().right).toBeLessThan(
          currency.getBoundingClientRect().left + 1
        )
        return row
      }
    )
    for (const [index, next] of amounts.slice(1).entries()) {
      expect(next.getBoundingClientRect().top).toBeGreaterThan(
        amounts[index].getBoundingClientRect().bottom
      )
    }
    const typeBox = surface(type)
    const bankBox = surface(bank)
    expect(bankBox.top).toBeCloseTo(typeBox.top, 0)
    await userEvent.click(bank)
    const search = await body.findByRole('combobox', { name: 'Search banks' })
    await userEvent.type(search, 'HSBC')
    const option = await body.findByRole('option', { name: 'HSBC UK' })
    const bankName = within(option).getByText('HSBC')
    const country = within(option).getByText('UK')
    expect(country.getBoundingClientRect().left).toBeGreaterThanOrEqual(
      bankName.getBoundingClientRect().right
    )
    expect(getComputedStyle(country).fontSize).toBe(
      getComputedStyle(bankName).fontSize
    )
    await userEvent.click(option)
    await userEvent.click(type)
    await userEvent.click(await body.findByRole('option', { name: 'Cash' }))
    expect(form.queryByRole('combobox', { name: /^Bank(?:\s|$)/ })).toBeNull()
    expect(surface(type).width).toBeGreaterThan(typeBox.width)
  },
}
export const CompactAccountFieldsMobile: Story = {
  ...CompactAccountFields,
  globals: { viewport: { value: 'iphone13' } },
}

export const AccountsPage: Story = {
  parameters: { layout: 'fullscreen' },
  render: () => (
    <div data-testid="accounts-page">
      <Accounts />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const host = canvas.getByTestId('accounts-page')
    const content = host.firstElementChild!
    expect(content.getBoundingClientRect().width).toBe(
      Math.min(500, host.clientWidth)
    )
    expect(host.scrollWidth).toBeLessThanOrEqual(host.clientWidth)
    for (const row of within(content as HTMLElement).getAllByRole('button')) {
      expect(row.getBoundingClientRect().height).toBeGreaterThanOrEqual(48)
      expect(row.scrollWidth).toBeLessThanOrEqual(row.clientWidth)
    }
    expect(
      canvas.getByRole('button', { name: /HSBC USD/ }).getBoundingClientRect()
        .height
    ).toBe(48)
  },
}

export const AccountsPageMobile: Story = {
  ...AccountsPage,
  globals: { viewport: { value: 'iphone13' } },
}
