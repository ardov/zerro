import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { useAppSelector } from '@/store'
import { core } from '@/zerro-core/redux'
import { useEditDialog } from './screen'

const meta = {
  title: 'App/Budgets/EnvelopeEditDialog',
  tags: ['autodocs'],
  parameters: {
    app: { scenario: 'demo', route: '/budget', globalWidgets: true },
  },
} satisfies Meta

export default meta
type Story = StoryObj

function EditHarness({ categoryName = 'Food' }: { categoryName?: string }) {
  const open = useEditDialog()
  const envelopes = useAppSelector(core.envelopes.selectAll)
  const [id] = useState(
    () => Object.values(envelopes).find(e => e.name === categoryName)!.id
  )
  const envelope = envelopes[id]
  return (
    <>
      <button type="button" onClick={() => open(id)}>
        Edit envelope
      </button>
      <output aria-label="Stored name">{envelope?.originalName}</output>
    </>
  )
}

const openDialog = async (canvasElement: HTMLElement) => {
  const canvas = within(canvasElement)
  const body = within(canvasElement.ownerDocument.body)
  await userEvent.click(canvas.getByRole('button', { name: 'Edit envelope' }))
  await body.findByRole('dialog')
  return body
}

export const PickingFromTheSelects: Story = {
  render: () => <EditHarness />,
  play: async ({ canvasElement }) => {
    const body = await openDialog(canvasElement)

    const visibility = body.getByRole('combobox', {
      name: /Show in budget|Показывать/i,
    })
    const before = visibility.textContent
    await userEvent.click(visibility)
    const list = await body.findByRole('listbox')
    const options = within(list).getAllByRole('option')
    const next = options.find(o => o.textContent !== before)!
    const nextLabel = next.textContent
    await userEvent.click(next)

    await waitFor(() => expect(body.queryByRole('listbox')).toBeNull())
    await waitFor(() => expect(visibility).toHaveTextContent(nextLabel!))

    const currency = body.getByRole('combobox', { name: /Currency|Валюта/i })
    await userEvent.click(currency)
    const codes = await body.findByRole('listbox')
    const code = within(codes).getAllByRole('option')[0]
    const chosen = code.textContent!.slice(0, 3)
    await userEvent.click(code)
    await waitFor(() => expect(currency).toHaveTextContent(chosen))
  },
}

export const ReturnsFocusAfterRemount: Story = {
  render: PickingFromTheSelects.render,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const body = within(canvasElement.ownerDocument.body)
    const trigger = canvas.getByRole('button', { name: 'Edit envelope' })

    for (let i = 0; i < 2; i++) {
      await userEvent.click(trigger)
      const dialog = await body.findByRole('dialog')
      const name = within(dialog).getByRole('textbox', { name: 'Name' })
      if (window.innerWidth < 500) {
        await waitFor(() => expect(name.closest('form')).toHaveFocus())
        await expect(name).not.toHaveFocus()
      } else {
        await waitFor(() => expect(name).toHaveFocus())
      }
      await expect(name).toHaveValue(i === 0 ? 'Food' : 'Groceries')
      if (i === 0) {
        await userEvent.clear(name)
        await userEvent.type(name, 'Groceries')
        await expect(canvas.getByLabelText('Stored name')).toHaveTextContent(
          'Food'
        )
      }
      await userEvent.keyboard('{Escape}')
      await waitFor(() => expect(dialog).not.toBeVisible())
      await expect(canvas.getByLabelText('Stored name')).toHaveTextContent(
        'Groceries'
      )
      await waitFor(() => expect(trigger).toHaveFocus())
    }
  },
}

export const PickingColor: Story = {
  render: () => <EditHarness />,
  play: async ({ canvasElement }) => {
    const body = await openDialog(canvasElement)
    const trigger = body.getByRole('button', { name: 'Color and icon' })
    const field = body
      .getByRole('textbox', { name: 'Name' })
      .closest('[data-field-control]')!.parentElement!
    await waitFor(() => {
      const circle = trigger.getBoundingClientRect()
      const box = field.getBoundingClientRect()
      expect(circle.left - box.left).toBeCloseTo(8, 0)
      expect(circle.top - box.top).toBeCloseTo(8, 0)
      expect(box.bottom - circle.bottom).toBeCloseTo(8, 0)
    })
    await userEvent.click(trigger)
    const picker = await body.findByRole('dialog', { name: 'Color and icon' })
    await userEvent.click(
      within(picker).getByRole('button', { name: '#414141' })
    )
    await userEvent.click(within(picker).getByRole('button', { name: 'Pizza' }))
    await expect(trigger.querySelector('span[aria-hidden]')).toHaveStyle({
      backgroundColor: '#414141',
    })
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(trigger).toHaveFocus())
    await userEvent.click(trigger)
    const reopened = await body.findByRole('dialog', { name: 'Color and icon' })
    await expect(
      within(reopened).getByRole('button', { name: 'Pizza' })
    ).toHaveAttribute('aria-pressed', 'true')
  },
}

export const AutosaveAndValidate: Story = {
  render: PickingFromTheSelects.render,
  play: async ({ canvasElement }) => {
    const body = await openDialog(canvasElement)
    const dialog = body.getByRole('dialog')
    const form = within(dialog)
    const name = form.getByRole('textbox', { name: 'Name' })
    await userEvent.clear(name)
    await userEvent.tab()
    await waitFor(() => expect(name).toHaveAttribute('aria-invalid', 'true'))
    await expect(dialog).toBeVisible()
    await userEvent.type(name, 'Food')
    const income = form.getByRole('combobox', { name: /^Income/ })
    const before = income.textContent
    await userEvent.click(income)
    const list = await body.findByRole('listbox')
    const next = within(list)
      .getAllByRole('option')
      .find(option => option.textContent !== before)!
    const selected = next.textContent!
    await userEvent.click(next)
    await expect(
      form.queryByRole('button', { name: 'Clear selection' })
    ).toBeNull()
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(dialog).not.toBeVisible())
    await userEvent.click(
      within(canvasElement).getByRole('button', { name: 'Edit envelope' })
    )
    const reopened = await body.findByRole('dialog')
    await expect(
      within(reopened).getByRole('combobox', { name: /^Income/ })
    ).toHaveTextContent(selected)
  },
}

export const Mobile: Story = {
  ...PickingFromTheSelects,
  globals: { viewport: { value: 'zerro499' } },
}
export const MobileDismiss: Story = {
  ...ReturnsFocusAfterRemount,
  globals: { viewport: { value: 'zerro499' } },
}
export const MobileColor: Story = {
  ...PickingColor,
  globals: { viewport: { value: 'zerro499' } },
}

function ArchiveHarness() {
  const open = useEditDialog()
  const envelopes = useAppSelector(core.envelopes.selectAll)
  return (
    <>
      {['Food', 'Groceries'].map(name => (
        <button
          key={name}
          type="button"
          onClick={() =>
            open(Object.values(envelopes).find(env => env.name === name)!.id)
          }
        >
          Edit {name}
        </button>
      ))}
    </>
  )
}

export const ArchiveCategory: Story = {
  render: () => <ArchiveHarness />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const body = within(canvasElement.ownerDocument.body)
    const open = async (name: string, archived = false) => {
      await userEvent.click(
        canvas.getByRole('button', { name: `Edit ${name}` })
      )
      return body.findByRole('dialog', {
        name: archived ? 'Archived category' : 'Category',
      })
    }
    const archive = (dialog: HTMLElement) =>
      userEvent.click(within(dialog).getByRole('button', { name: 'Archive' }))
    const restore = (dialog: HTMLElement) =>
      userEvent.click(
        within(dialog).getByRole('button', { name: 'Restore from archive' })
      )
    const close = async (dialog: HTMLElement) => {
      await userEvent.keyboard('{Escape}')
      await waitFor(() => expect(dialog).not.toBeVisible())
    }
    const archiveParent = async (choice: string) => {
      await archive(await body.findByRole('dialog', { name: 'Category' }))
      const question = await body.findByRole('dialog', {
        name: 'Archive “Food” with its subcategories?',
      })
      await userEvent.click(
        within(question).getByRole('button', { name: choice })
      )
      return body.findByRole('dialog', { name: 'Archived category' })
    }

    await archive(await open('Groceries'))
    await restore(
      await body.findByRole('dialog', { name: 'Archived category' })
    )
    await close(await body.findByRole('dialog', { name: 'Category' }))

    await open('Food')
    await close(await archiveParent('This category only'))
    await close(await open('Groceries'))

    await restore(await open('Food', true))
    await close(await archiveParent('Include subcategories'))
    await open('Groceries', true)
  },
}

export const DeleteCategory: Story = {
  render: () => <EditHarness categoryName="Groceries" />,
  play: async ({ canvasElement }) => {
    const body = await openDialog(canvasElement)
    const editor = within(await body.findByRole('dialog', { name: 'Category' }))
    const income = editor.getByRole('checkbox', { name: 'Income' })
    const before = income.getAttribute('aria-checked')
    await userEvent.click(income)
    await waitFor(() =>
      expect(income.getAttribute('aria-checked')).not.toBe(before)
    )
    const removalName = /Delete “Groceries”/
    // The card re-creates its content under the confirmation.
    const deleteFocused = () =>
      waitFor(() => {
        const card = body.getByRole('dialog', { name: 'Category' })
        const button = within(card).getByRole('button', { name: 'Delete…' })
        expect(button).toHaveFocus()
        return button
      })
    await userEvent.click(editor.getByRole('button', { name: 'Delete…' }))
    const cancelled = await body.findByRole('dialog', { name: removalName })
    await userEvent.click(
      within(cancelled).getByRole('button', { name: 'Cancel' })
    )
    await deleteFocused()
    await userEvent.keyboard('{Enter}')
    const escaped = await body.findByRole('dialog', { name: removalName })
    await waitFor(() =>
      expect(
        within(escaped).getByRole('button', { name: 'Cancel' })
      ).toHaveFocus()
    )
    await userEvent.keyboard('{Escape}')
    await userEvent.click(await deleteFocused())
    const removal = await body.findByRole('dialog', { name: removalName })
    expect(
      within(removal).getByRole('combobox', { name: /Replace with category/ })
    ).toHaveTextContent('Food')
    await userEvent.click(
      within(removal).getByRole('button', { name: 'Clear selection' })
    )
    const [deleteButton, cancelButton] = within(removal).getAllByRole(
      'button',
      {
        name: /^(Delete without replacement|Cancel)$/,
      }
    )
    expect(deleteButton).toHaveAccessibleName('Delete without replacement')
    expect(cancelButton).toHaveAccessibleName('Cancel')
    await userEvent.click(deleteButton)
    await waitFor(() => expect(body.queryByRole('dialog')).toBeNull())
    expect(
      within(canvasElement).getByLabelText('Stored name')
    ).toBeEmptyDOMElement()
  },
}

export const ReplacementForParent: Story = {
  parameters: { app: { scenario: 'transaction-filters' } },
  render: () => <EditHarness categoryName="Food" />,
  play: async ({ canvasElement }) => {
    const body = await openDialog(canvasElement)
    const editor = within(await body.findByRole('dialog', { name: 'Category' }))
    await userEvent.click(editor.getByRole('button', { name: 'Delete…' }))
    const removal = within(
      await body.findByRole('dialog', { name: 'Delete “Food”?' })
    )
    await userEvent.click(
      removal.getByRole('combobox', { name: /Replace with category/ })
    )
    const list = within(await body.findByRole('listbox'))
    expect(list.getByRole('option', { name: 'Groceries' })).toBeVisible()
    expect(list.queryByRole('option', { name: 'Food' })).toBeNull()
  },
}
