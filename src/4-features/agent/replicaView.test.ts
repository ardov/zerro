import { expect, it } from 'vitest'
import { hydrateCorruptOutbox, hydrateRecoveryOutbox } from '@/store/data'
import { selectDisplayedData, selectHistoryPoint } from '@/store/history'
import { makeTripStore } from '@/zerro-core/support/testing/tripTransactions'
import { createAgentRegistry } from '.'
import { makeAgentHarness } from './testing'

function fixture() {
  const harness = makeAgentHarness(makeTripStore())
  const { store, lists } = harness
  const { callTool } = createAgentRegistry(store, list => lists.push(list))
  const edit = (comment: string) =>
    callTool('edit_transactions', { ids: ['train'], changes: { comment } })
  return { store, lists, callTool, edit }
}

it('sees the History point the person sees, shows lists there and blocks staging', async () => {
  const { store, lists, callTool, edit } = fixture()
  expect(edit('Earlier comment')).toMatchObject({ status: 'staged' })
  expect(edit('Pending comment')).toMatchObject({ status: 'staged' })
  await store.dispatch(selectHistoryPoint({ kind: 'local', index: 0 }))
  const before = store.getState()
  expect(selectDisplayedData(before).transaction.train.comment).toBe(
    'Earlier comment'
  )
  expect(before.data.base.transaction.train.comment).toBe('Train tickets')
  expect(
    callTool('search_transactions', {
      query: {
        clauses: [
          { kind: 'expression', rule: { kind: 'ids', ids: ['train'] } },
        ],
      },
    })
  ).toMatchObject({
    status: 'read-only',
    result: { items: [{ id: 'train', comment: 'Earlier comment' }] },
  })
  expect(
    callTool('open_transaction_list', { query: { clauses: [] } })
  ).toMatchObject({ ok: true, status: 'displayed' })
  expect(lists).toHaveLength(1)
  expect(edit('Blocked edit')).toMatchObject({
    ok: false,
    error: { code: 'blocked' },
  })
  expect(store.getState().data.outbox).toBe(before.data.outbox)
  expect(store.getState().data.current).toBe(before.data.current)
})

it.each(['journal', 'outbox'] as const)(
  'preserves the replica during %s recovery',
  reason => {
    const { store, edit } = fixture()
    expect(edit('Pending comment')).toMatchObject({ status: 'staged' })
    const { base, outbox } = store.getState().data
    if (reason === 'journal') {
      store.dispatch(
        hydrateRecoveryOutbox({
          rootUserId: 1,
          outbox,
          reason: 'Journal unavailable',
        })
      )
    } else {
      store.dispatch(
        hydrateCorruptOutbox({ rootUserId: 1, base, reason: 'Invalid outbox' })
      )
    }
    const before = store.getState().data
    expect(edit('Blocked edit')).toMatchObject({
      ok: false,
      error: { code: 'blocked' },
    })
    expect(store.getState().data.outbox).toBe(before.outbox)
    expect(store.getState().data.current).toBe(before.current)
  }
)
