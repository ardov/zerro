import { describe, expect, it } from 'vitest'
import {
  beginPush,
  buildOutboxTransport,
  parseCommandOutbox,
  replayOutbox,
} from '@/zerro-core/replica'
import {
  makeAccount,
  makeStore,
  makeUser,
} from '@/zerro-core/support/testing/zenmoneyTestData'
import { convertDiff } from './converters'

function restoreOutbox(operations: unknown[]) {
  return parseCommandOutbox(
    JSON.parse(JSON.stringify([{ issuedAt: 1000, operations }]))
  )
}

describe('account wire contract', () => {
  it('sends a non-null correction mode when replaying a minimal data-account creation', () => {
    const base = makeStore({
      user: { 1: makeUser({ id: 1, parent: null, currency: 2 }) },
    })
    // The persisted command predates the default fix and contains no mode.
    const outbox = restoreOutbox([
      {
        type: 'account.create',
        value: {
          id: 'data-account',
          instrument: 2,
          title: '🤖 [Zerro Data]',
        },
      },
    ])
    const patch = buildOutboxTransport(base, outbox, 2000)
    expect(patch).toBeDefined()
    const wire = JSON.parse(JSON.stringify(convertDiff.toServer(patch!)))
    expect(wire.account).toHaveLength(1)
    expect(wire.account[0]).toMatchObject({
      id: 'data-account',
      enableCorrection: false,
      balanceCorrectionType: 'disabled',
    })
  })

  it('sends a correction mode for a restored legacy sparse patch', () => {
    const base = makeStore({
      user: { 1: makeUser({ id: 1, parent: null, currency: 2 }) },
      account: { cash: makeAccount({ id: 'cash', enableCorrection: true }) },
    })
    const outbox = restoreOutbox([
      { type: 'account.patch', value: { id: 'cash', title: 'Renamed' } },
    ])
    const sent = (snapshot: typeof base) =>
      convertDiff.toServer(beginPush({ base: snapshot, outbox }, 2000)!.request)
        .account

    expect(
      replayOutbox(base, outbox).account.cash.balanceCorrectionType
    ).toBeNull()
    expect(sent(base)).toMatchObject([
      { id: 'cash', title: 'Renamed', balanceCorrectionType: 'request' },
    ])
    const cash = {
      ...base.account.cash,
      changed: 5000,
      balanceCorrectionType: 'updateBalance',
    }
    expect(sent({ ...base, account: { cash } })).toMatchObject([
      { id: 'cash', title: 'Renamed', balanceCorrectionType: 'updateBalance' },
    ])
  })
})
