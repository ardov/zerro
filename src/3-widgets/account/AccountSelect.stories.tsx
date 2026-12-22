import { useState, type ReactNode } from 'react'
import { Provider } from 'react-redux'
import { configureStore } from '@reduxjs/toolkit'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, userEvent, within, waitFor } from 'storybook/test'
import { rootReducer } from '@/store/rootReducer'
import { makeTestRootState } from '@/store/testing'
import {
  makeStore,
  makeAccount,
  makeInstrument,
} from '@/zerro-core/support/testing/zenmoneyTestData'
import { ZERRO_DATA_ACCOUNT_NAME } from '@/zerro-core/constants'
import { Button } from '@/6-shared/ui/kit/Button'
import { AccountSelect } from './AccountSelect'
import { AccountMultiSelect } from './AccountMultiSelect'
import { bankIconById } from '@/6-shared/zenmoney-assets/bankIcons'
const meta = {
  title: 'App/Accounts/Selectors',
  parameters: { app: { scenario: 'demo' }, layout: 'centered' },
} satisfies Meta
export default meta
type Story = StoryObj
function Fixtures({ children }: { children: ReactNode }) {
  const [store] = useState(() =>
    configureStore({
      reducer: rootReducer,
      preloadedState: makeTestRootState(
        makeStore({
          instrument: {
            1: makeInstrument({ id: 1, shortTitle: 'USD' }),
            2: makeInstrument({ id: 2, shortTitle: 'EUR' }),
          },
          account: {
            cash: makeAccount({
              id: 'cash',
              title: 'Cash',
              archive: false,
              balance: 1234.56,
            }),
            bank: makeAccount({
              id: 'bank',
              title: 'Bank',
              archive: false,
              company: 12574,
              type: 'ccard',
              balance: -42.5,
              instrument: 2,
            }),
            service: makeAccount({
              id: 'service',
              title: ZERRO_DATA_ACCOUNT_NAME,
              archive: true,
            }),
            old: makeAccount({
              id: 'old',
              title: 'Old bank',
              archive: true,
              company: 4417,
              type: 'checking',
            }),
          },
        })
      ),
      middleware: getDefault =>
        getDefault({ serializableCheck: false, immutableCheck: false }),
    })
  )
  return <Provider store={store}>{children}</Provider>
}
function Demo({
  multiple = false,
  service = false,
}: {
  multiple?: boolean
  service?: boolean
}) {
  const [value, setValue] = useState(service ? 'service' : 'cash')
  const [values, setValues] = useState([service ? 'service' : 'old'])
  return (
    <Fixtures>
      {multiple ? (
        <AccountMultiSelect
          value={values}
          onChange={setValues}
          trigger={<Button>Accounts</Button>}
        />
      ) : (
        <AccountSelect
          label="From account"
          value={value}
          onChange={setValue}
          excludeIds={['bank']}
          trigger={<Button>Choose account</Button>}
        />
      )}
      <output aria-label="Selection">
        {multiple ? values.join(',') : value}
      </output>
    </Fixtures>
  )
}
export const Single: Story = {
  render: () => <Demo />,
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement),
      body = within(canvasElement.ownerDocument.body)
    const trigger = canvas.getByRole('combobox', { name: 'Choose account' })
    await userEvent.click(trigger)
    const search = await body.findByRole('combobox', { name: 'From account' })
    await step('Expand archived accounts and reset on close', async () => {
      await expect(
        body.queryByRole('option', { name: /^Old bank/ })
      ).not.toBeInTheDocument()
      await userEvent.click(body.getByRole('button', { name: 'Show archived' }))
      await expect(search).toHaveFocus()
      const archived = body.getByRole('group', { name: 'Archived' })
      await expect(
        within(archived).getByRole('option', { name: /^Old bank/ })
      ).toBeVisible()
      await expect(
        within(archived).queryByRole('option', { name: /^Cash/ })
      ).not.toBeInTheDocument()
      await expect(
        body.getByRole('option', { name: /^Old bank/ })
      ).toBeVisible()
      await expect(
        body.queryByRole('option', { name: /^Bank/ })
      ).not.toBeInTheDocument()
      await userEvent.keyboard('{Escape}')
      await waitFor(() =>
        expect(body.queryByRole('listbox')).not.toBeInTheDocument()
      )
      await waitFor(() => expect(trigger).toHaveFocus())
      await userEvent.click(trigger)
      await body.findByRole('listbox')
      await expect(
        body.queryByRole('option', { name: /^Old bank/ })
      ).not.toBeInTheDocument()
    })
    await step('Search archives and retain a selected archive', async () => {
      const input = body.getByRole('combobox', { name: 'From account' })
      await userEvent.type(input, 'Щдв')
      await expect(input).toHaveValue('Щдв')
      await expect(body.getByRole('group', { name: 'Archived' })).toBeVisible()
      await userEvent.click(body.getByRole('option', { name: /^Old bank/ }))
      await expect(canvas.getByLabelText('Selection')).toHaveTextContent('old')
      await waitFor(() => expect(trigger).toHaveFocus())
      await userEvent.click(trigger)
      await expect(
        await body.findByRole('option', { name: /^Old bank/ })
      ).toHaveAttribute('aria-selected', 'true')
    })
  },
}
export const Multiple: Story = {
  render: () => <Demo multiple />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement),
      body = within(canvasElement.ownerDocument.body)
    await userEvent.click(canvas.getByRole('combobox', { name: 'Accounts' }))
    await expect(
      await body.findByRole('option', { name: /^Old bank/ })
    ).toHaveAttribute('aria-selected', 'true')
    const image = await within(
      body.getByRole('option', { name: /^Old bank/ })
    ).findByAltText<HTMLImageElement>('')
    await waitFor(() => expect(image.naturalWidth).toBeGreaterThan(0))
    await userEvent.click(body.getByRole('option', { name: /^Cash/ }))
    await expect(canvas.getByLabelText('Selection')).toHaveTextContent(
      'old,cash'
    )
    await userEvent.click(body.getByRole('option', { name: /^Old bank/ }))
    await expect(canvas.getByLabelText('Selection')).toHaveTextContent(/^cash$/)
    await expect(body.getByRole('listbox')).toBeVisible()
  },
}

function BankMarksDemo() {
  const [value, setValue] = useState('bank')
  return (
    <Fixtures>
      <AccountSelect label="Account" value={value} onChange={setValue} />
    </Fixtures>
  )
}

export const BankMarks: Story = {
  render: () => <BankMarksDemo />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const body = within(canvasElement.ownerDocument.body)
    const trigger = canvas.getByRole('combobox', { name: 'Account Bank' })
    const selectedImage = await canvas.findByAltText<HTMLImageElement>('')
    await waitFor(() => expect(selectedImage.naturalWidth).toBeGreaterThan(0))
    await userEvent.click(trigger)
    const bank = await body.findByRole('option', { name: /^Bank/ })
    const image = await within(bank).findByAltText<HTMLImageElement>('')
    expect(image).toHaveAttribute('src', bankIconById[12574])
    expect(image).toHaveAttribute('alt', '')
    await waitFor(() => expect(image.naturalWidth).toBeGreaterThan(0))
    await waitFor(() => {
      expect(image.getBoundingClientRect().width).toBe(20)
      expect(image.getBoundingClientRect().height).toBe(20)
    })
    const cash = body.getByRole('option', { name: /^Cash/ })
    expect(cash).toHaveTextContent('1 234,56 USD')
    expect(bank).toHaveTextContent('−42,50 EUR')
    expect(cash.querySelector('img')).toBeNull()
    await userEvent.click(cash)
    await waitFor(() => expect(trigger).toHaveTextContent('Cash'))
    expect(canvasElement.querySelector('img')).toBeNull()
  },
}

export const Balances: Story = {
  render: () => <BankMarksDemo />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const body = within(canvasElement.ownerDocument.body)
    await userEvent.click(
      canvas.getByRole('combobox', { name: 'Account Bank' })
    )
    await expect(
      await body.findByRole('option', { name: /^Cash/ })
    ).toHaveTextContent('1 234,56 USD')
    await expect(body.getByRole('option', { name: /^Bank/ })).toHaveTextContent(
      '−42,50 EUR'
    )
    await userEvent.click(body.getByRole('button', { name: 'Show archived' }))
    await expect(
      await body.findByRole('option', { name: /^Old bank/ })
    ).toHaveTextContent('0 USD')
  },
}

export const MobileBalances: Story = {
  ...Balances,
  globals: { viewport: { value: 'zerro499' } },
}

export const MobileBankMarks: Story = {
  ...BankMarks,
  globals: { viewport: { value: 'zerro499' } },
}

export const SelectedServiceAccount: Story = {
  render: () => <Demo service />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement),
      body = within(canvasElement.ownerDocument.body)
    const trigger = canvas.getByRole('combobox', { name: 'Choose account' })
    await userEvent.click(trigger)
    await expect(
      await body.findByRole('option', { name: /Zerro Data/ })
    ).toHaveAttribute('aria-selected', 'true')
    await userEvent.click(body.getByRole('option', { name: /^Cash/ }))
    await waitFor(() => expect(trigger).toHaveFocus())
    await userEvent.click(trigger)
    await userEvent.click(
      await body.findByRole('button', { name: 'Show archived' })
    )
    await expect(
      body.queryByRole('option', { name: /Zerro Data/ })
    ).not.toBeInTheDocument()
    await userEvent.type(
      body.getByRole('combobox', { name: 'From account' }),
      'Zerro'
    )
    await expect(
      body.queryByRole('option', { name: /Zerro Data/ })
    ).not.toBeInTheDocument()
  },
}
export const SelectedServiceAccountMultiple: Story = {
  render: () => <Demo multiple service />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement),
      body = within(canvasElement.ownerDocument.body)
    await userEvent.click(canvas.getByRole('combobox', { name: 'Accounts' }))
    const option = await body.findByRole('option', { name: /Zerro Data/ })
    await expect(option).toHaveAttribute('aria-selected', 'true')
    await userEvent.click(option)
    await expect(
      body.queryByRole('option', { name: /Zerro Data/ })
    ).not.toBeInTheDocument()
    await expect(canvas.getByLabelText('Selection')).toBeEmptyDOMElement()
  },
}
