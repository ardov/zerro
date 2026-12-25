import { beforeEach, expect, it, vi } from 'vitest'
import * as Sentry from '@sentry/browser'
import {
  applyPatch,
  eachReferenceIssue,
  reportableRecoveryReason,
} from '@/zerro-core/replica'
import {
  makeAccount,
  makeMerchant,
  makeStore,
  makeUser,
  makeInstrument,
  makeTransaction,
} from '@/zerro-core/support/testing/zenmoneyTestData'

vi.mock('@sentry/browser', () => ({
  captureMessage: vi.fn(),
  captureException: vi.fn(),
}))
vi.mock('@/6-shared/config', () => ({ isProduction: true }))

beforeEach(() => {
  vi.resetModules()
  vi.clearAllMocks()
})

it('groups full reload failures by stage and status', async () => {
  const { captureReloadFailure } = await import('./diagnostics')
  captureReloadFailure('request', 401)
  expect(Sentry.captureException).toHaveBeenCalledExactlyOnceWith(
    new Error('Full reload failed: request (HTTP 401)'),
    {
      fingerprint: ['zenmoney-reload', 'request', '401'],
      tags: { source: 'Full reload', kind: 'request', status: '401' },
    }
  )
})

function dataset() {
  return makeStore({
    instrument: { 1: makeInstrument({ id: 1 }) },
    user: { 1: makeUser({ id: 1, parent: null, currency: 1, country: null }) },
  })
}

it('reports malformed original currency IDs but accepts missing dictionary entries', async () => {
  const { captureDataWarnings } = await import('./diagnostics')
  const store = dataset()
  store.account.cash = makeAccount({ id: 'cash' })
  const legs = { incomeAccount: 'cash', outcomeAccount: 'cash' }
  store.transaction.expense = makeTransaction({
    id: 'expense',
    ...legs,
    opOutcome: 3.25,
    opOutcomeInstrument: 12265,
  })
  store.transaction.income = makeTransaction({
    id: 'income',
    ...legs,
    opIncome: 2.5,
    opIncomeInstrument: 402451,
  })
  captureDataWarnings(store, 'local')
  expect(Sentry.captureMessage).not.toHaveBeenCalled()

  store.transaction.expense.opOutcomeInstrument = -1
  captureDataWarnings(store, 'local')
  expect(Sentry.captureMessage).toHaveBeenCalledExactlyOnceWith(
    'Zenmoney transaction.opOutcomeInstrument: invalid_type',
    expect.objectContaining({
      tags: expect.objectContaining({ expected: 'non-negative integer' }),
    })
  )
})

it('groups by entity, field, reason and types without sending row data or indexes', async () => {
  const { captureDataWarnings } = await import('./diagnostics')
  const store = dataset()
  const owners = [undefined, undefined, null, '1', 999, 1]
  for (const [index, user] of owners.entries()) {
    const id = `private-id-${index}`
    const row = makeMerchant({
      id,
      title: 'private-title',
      user: user as number,
    })
    if (user === undefined) delete row.user
    store.merchant[id] = row
  }
  captureDataWarnings(store, 'local')
  captureDataWarnings(store, 'local')
  const calls = vi.mocked(Sentry.captureMessage).mock.calls
  expect(calls).toHaveLength(4)
  const tags = {
    entity: 'merchant',
    field: 'user',
    expected: 'number',
    source: 'local',
  }
  for (const [reason, actual, count] of [
    ['missing_field', 'undefined', 2],
    ['invalid_type', 'null', 1],
    ['invalid_type', 'string', 1],
    ['missing_reference', 'number', 1],
  ]) {
    const fingerprint = [
      'zenmoney-field',
      tags.entity,
      tags.field,
      reason,
      tags.expected,
      actual,
    ]
    expect(calls).toContainEqual([
      `Zenmoney merchant.user: ${reason}`,
      {
        level: 'warning',
        fingerprint,
        tags: { ...tags, reason, actual },
        extra: { count },
      },
    ])
  }
  captureDataWarnings(store, 'full-reload')
  expect(calls).toHaveLength(8)
})

it('checks ordinary fields, list members and target-only deletions after a pull', async () => {
  const { captureDataWarnings } = await import('./diagnostics')
  const before = dataset()
  const row = makeTransaction({
    id: 'private-id',
    tag: [42 as never],
    opOutcomeInstrument: '1' as never,
    comment: { secret: 'private' } as never,
    date: '2026-02-31',
    payee: undefined,
  })
  Reflect.deleteProperty(row, 'outcome')
  const after = { ...before, transaction: { [row.id]: row }, instrument: {} }
  captureDataWarnings(after, 'pull', before)
  const reports = vi
    .mocked(Sentry.captureMessage)
    .mock.calls.map(([, context]) => context)
  for (const [entity, field, reason, actual] of [
    ['transaction', 'comment', 'invalid_type', 'object'],
    ['transaction', 'payee', 'invalid_type', 'undefined'],
    ['transaction', 'outcome', 'missing_field', 'undefined'],
    ['transaction', 'date', 'invalid_value', 'string'],
    ['transaction', 'opOutcomeInstrument', 'invalid_type', 'string'],
    ['transaction', 'tag', 'invalid_type', 'number'],
    ['user', 'currency', 'missing_reference', 'number'],
  ])
    expect(reports).toContainEqual(
      expect.objectContaining({
        tags: expect.objectContaining({ entity, field, reason, actual }),
      })
    )
  expect(JSON.stringify(reports)).not.toContain('private')
})

it('reports a missing timestamp once on reload and preserves the stored date on a sparse pull', async () => {
  const { captureDataWarnings } = await import('./diagnostics')
  const { sync } = await import('./api/syncDiff')
  const { zenmoney } = await import('./api/zenmoney')
  const row = makeTransaction({ id: 'purchase', created: 735000 })
  const wireRow = { ...row, changed: '123' }
  Reflect.deleteProperty(wireRow, 'created')
  vi.spyOn(zenmoney, 'fetchDiff').mockResolvedValue({
    serverTimestamp: 200,
    transaction: [wireRow as never],
  })
  const before = dataset()
  const full = await sync('fixture', 'app', { serverTimestamp: 0 })
  if (!full.data) throw new Error(full.error)
  captureDataWarnings(applyPatch(before, full.data), 'full-reload')
  const timestampMessages = () =>
    vi
      .mocked(Sentry.captureMessage)
      .mock.calls.map(([message]) => message)
      .filter(message =>
        /^Zenmoney transaction\.(created|changed):/.test(message)
      )
  expect(timestampMessages()).toEqual([
    'Zenmoney transaction.changed: invalid_type',
    'Zenmoney transaction.created: missing_field',
  ])

  vi.mocked(Sentry.captureMessage).mockClear()
  vi.mocked(zenmoney.fetchDiff).mockResolvedValue({
    serverTimestamp: 201,
    transaction: [{ id: row.id, changed: 200 } as never],
  })
  before.transaction[row.id] = row
  const pull = await sync('fixture', 'app', { serverTimestamp: 200000 })
  if (!pull.data) throw new Error(pull.error)
  const after = applyPatch(before, pull.data)
  captureDataWarnings(after, 'pull', before)
  expect(after.transaction[row.id]).toMatchObject({
    created: 735000,
    changed: 200000,
  })
  expect(timestampMessages()).toEqual([])
})

it('does not let a diagnostic failure interrupt loading', async () => {
  const { captureDataWarnings } = await import('./diagnostics')
  vi.mocked(Sentry.captureMessage).mockImplementationOnce(() => {
    throw new Error('telemetry unavailable')
  })
  expect(() =>
    captureDataWarnings(
      {
        ...dataset(),
        merchant: { shop: makeMerchant({ id: 'shop', user: null }) },
      },
      'local'
    )
  ).not.toThrow()
})

it('groups recovery errors independently of row indexes and separates failure reasons', async () => {
  const { captureError } = await import('./diagnostics')
  const store = dataset()
  for (const [index, value] of [undefined, '42', 42, 99].entries()) {
    const id = String(index)
    const row = makeTransaction({ id, outcomeInstrument: value as number })
    if (value === undefined) Reflect.deleteProperty(row, 'outcomeInstrument')
    store.transaction[id] = row
  }
  eachReferenceIssue(store, issue => {
    if (issue.reference.field === 'outcomeInstrument')
      captureError(
        new Error(
          `Local journal recovery required: ${reportableRecoveryReason(issue.message)}`
        )
      )
  })
  const reports = vi
    .mocked(Sentry.captureException)
    .mock.calls.map(([, context]) => context)
  expect(reports).toHaveLength(4)
  const [missingField, wrongType, missingTarget, otherMissingTarget] = reports
  expect(missingField).toMatchObject({ tags: { reason: 'missing_field' } })
  expect(wrongType).toMatchObject({ tags: { reason: 'invalid_type' } })
  expect(missingTarget).toMatchObject({ tags: { reason: 'missing_reference' } })
  const fingerprints = reports.map(context =>
    JSON.stringify(context && 'fingerprint' in context && context.fingerprint)
  )
  expect(new Set(fingerprints).size).toBe(3)
  expect(otherMissingTarget).toEqual(missingTarget)
})
