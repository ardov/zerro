import {
  makeStore,
  makeAccount,
  makeInstrument,
  makeTag,
  makeUser,
  makeTransaction,
} from './zenmoneyTestData'

export function makeTripStore(plnRate = 0.25) {
  const tag = ['trip']
  const transaction = {
    train: makeTransaction({
      id: 'train',
      comment: 'Train tickets',
      outcome: 100,
      tag,
    }),
    food: makeTransaction({
      id: 'food',
      date: '2026-02-10',
      comment: 'Trip lunch',
      outcome: 40,
      tag,
    }),
    hotel: makeTransaction({
      id: 'hotel',
      comment: 'Hotel reservation',
      date: '2025-11-15',
      outcome: 320,
      outcomeInstrument: 2,
    }),
    refund: makeTransaction({
      id: 'refund',
      comment: 'Hotel refund',
      date: '2026-03-01',
      income: 20,
    }),
    transfer: makeTransaction({ id: 'transfer', income: 80, outcome: 80, tag }),
    unrelated: makeTransaction({
      id: 'unrelated',
      comment: 'Unrelated purchase',
      outcome: 200,
      outcomeInstrument: 2,
    }),
    income: makeTransaction({ id: 'income', income: 30, tag }),
    debt: makeTransaction({
      id: 'debt',
      incomeAccount: 'debts',
      outcome: 30,
      tag,
    }),
    deleted: makeTransaction({
      id: 'deleted',
      outcome: 50,
      tag,
      deleted: true,
    }),
  }
  return makeStore({
    user: { 1: makeUser({ id: 1, parent: null, currency: 1 }) },
    instrument: {
      1: makeInstrument({ id: 1, shortTitle: 'USD', rate: 1 }),
      2: makeInstrument({ id: 2, shortTitle: 'PLN', rate: plnRate }),
    },
    account: {
      card: makeAccount({ id: 'card', inBalance: true }),
      cash: makeAccount({ id: 'cash', inBalance: true }),
      debts: makeAccount({ id: 'debts', type: 'debt' }),
    },
    tag: { trip: makeTag({ id: 'trip', title: 'Poland' }) },
    transaction,
  })
}

export const tripQuery = {
  clauses: [
    {
      kind: 'expression',
      rule: {
        kind: 'spending',
        expenses: {
          kind: 'any',
          rules: [
            { kind: 'tag', ids: ['Poland'] },
            { kind: 'ids', ids: ['hotel'] },
            { kind: 'ids', ids: ['train', 'hotel', 'debt', 'transfer'] },
          ],
        },
        refunds: { kind: 'ids', ids: ['refund'] },
      },
    },
  ],
}
