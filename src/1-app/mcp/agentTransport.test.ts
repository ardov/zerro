import { afterEach, expect, it, vi } from 'vitest'
import { makeStoryStore } from 'stories/fixtures/storyStore'
import { setToken } from '@/store/token'
import { hydrateCorruptOutbox } from '@/store/data'
import { en } from './ui/messages'
import { i18n } from '@/6-shared/localization'
import { toast } from '@/6-shared/ui/kit/Toast'
import { Bot } from 'lucide-react'
import { bindAgentSession } from './AgentTools'

const openTransactionList = vi.fn()

/** Records every toast shown, in order. */
function recordToasts() {
  const add = vi
    .spyOn(toast, 'add')
    .mockImplementation(options => options.id ?? 'toast')
  return { add, lastTitle: () => add.mock.lastCall?.[0].title }
}

afterEach(() => {
  vi.restoreAllMocks()
  Reflect.deleteProperty(document, 'modelContext')
  delete window.zerroAgent
})

it('folds reads into one notification and colors only staged changes blue', async () => {
  const { add } = recordToasts()
  const registered = new Map<string, (input: unknown) => Promise<unknown>>()
  Object.defineProperty(document, 'modelContext', {
    configurable: true,
    value: {
      registerTool(tool: {
        name: string
        execute(input: unknown): Promise<unknown>
      }) {
        registered.set(tool.name, tool.execute)
      },
    },
  })
  const store = makeStoryStore('trip-transactions')
  const stop = bindAgentSession(store, openTransactionList)
  try {
    expect(add).not.toHaveBeenCalled()
    const api = window.zerroAgent!
    const discovered = api.listTools()
    expect(discovered.map(tool => tool.name).sort()).toEqual(
      Object.keys(en.actions)
        .filter(key => key !== 'listTools')
        .sort()
    )
    expect(add).toHaveBeenCalledTimes(1)
    api.callTool('get_accounts', {})
    api.callTool('open_transaction_list', { query: { clauses: [] } })
    const call = registered.get('edit_transactions')!
    const input = {
      ids: ['train'],
      changes: { comment: 'private fixture detail' },
    }
    await call(input)
    await call(input)
    const { base } = store.getState().data
    store.dispatch(
      hydrateCorruptOutbox({ rootUserId: 1, base, reason: 'Fixture' })
    )
    const outbox = store.getState().data.outbox
    await call({ ids: ['train'], changes: { comment: 'blocked change' } })
    expect(store.getState().data.outbox).toEqual(outbox)
    // listTools and get_accounts reuse one reading toast; the list, the edit
    // and the two unsuccessful edits each get their own.
    expect(add.mock.calls.map(([item]) => [item.id, item.type])).toEqual([
      ['agent-reading', 'neutral'],
      ['agent-reading', 'neutral'],
      [undefined, 'neutral'],
      [undefined, 'info'],
      [undefined, 'neutral'],
      [undefined, 'neutral'],
    ])
    expect(add.mock.calls.every(([item]) => item.data?.icon === Bot)).toBe(true)
    expect(add.mock.calls[4][0].description).toBe(
      i18n.t('agentActivity:errors.no_change')
    )
    expect(add.mock.calls[5][0].description).toBe(
      i18n.t('agentActivity:errors.blocked')
    )
    expect(JSON.stringify(add.mock.calls)).not.toContain(
      'private fixture detail'
    )
    store.dispatch(setToken(null))
    await call(input)
    expect(add).toHaveBeenCalledTimes(6)
  } finally {
    stop()
  }
})

it('describes reads and completed edits in Russian and counts only changed transactions', async () => {
  const { lastTitle } = recordToasts()
  const store = makeStoryStore()
  store.dispatch(setToken('fixture-session'))
  const stop = bindAgentSession(store, openTransactionList)
  const originalLanguage = i18n.language
  try {
    await i18n.changeLanguage('ru')
    const api = window.zerroAgent!
    api.callTool('get_accounts', {})
    expect(lastTitle()).toBe('Смотрю счета')

    const ids = Object.values(store.getState().data.current.transaction)
      .filter(row => !row.deleted && (row.income || row.outcome))
      .slice(0, 22)
      .map(row => row.id)
    const alreadyEdited = ids[21]
    for (const [count, title] of [
      [1, 'Изменил 1 операцию'],
      [2, 'Изменил 2 операции'],
      [5, 'Изменил 5 операций'],
      [11, 'Изменил 11 операций'],
      [21, 'Изменил 21 операцию'],
    ] as const) {
      const changes = { comment: `Test edit ${count}` }
      api.callTool('edit_transactions', { ids: [alreadyEdited], changes })
      expect(lastTitle()).toBe('Изменил 1 операцию')
      const batch = {
        ids: [alreadyEdited, ...ids.slice(0, count), ids[0]],
        changes,
      }
      api.callTool('edit_transactions', batch)
      expect(lastTitle()).toBe(title)
      api.callTool('edit_transactions', batch)
      expect(lastTitle()).toBe('Не изменил операции')
    }
  } finally {
    stop()
    await i18n.changeLanguage(originalLanguage)
  }
})

it('keeps discovery and duplicate replies in English while the tab translates the notification', async () => {
  const { add } = recordToasts()
  const stop = bindAgentSession(
    makeStoryStore('trip-transactions'),
    openTransactionList
  )
  const originalLanguage = i18n.language
  try {
    const api = window.zerroAgent!
    const input = {
      requestId: 'c3adc3c4-99f9-42eb-8524-decb7a61fd55',
      date: '2026-03-12',
      entry: { kind: 'expense', account: 'card', amount: 3 },
    }
    await i18n.changeLanguage('en')
    const catalog = api.listTools()
    expect(api.callTool('create_transaction', input)).toMatchObject({
      status: 'staged',
    })
    const duplicate = api.callTool('create_transaction', input)
    expect(duplicate).toMatchObject({
      error: {
        code: 'already_exists',
        message: expect.stringContaining('This transaction ID already exists.'),
      },
    })
    expect(add.mock.lastCall?.[0].description).toBe(
      'A transaction with this ID already exists.'
    )
    await i18n.changeLanguage('ru')
    expect(api.listTools()).toEqual(catalog)
    expect(api.callTool('create_transaction', input)).toEqual(duplicate)
    expect(add.mock.lastCall?.[0].description).toBe(
      'Операция с таким идентификатором уже существует.'
    )
  } finally {
    stop()
    await i18n.changeLanguage(originalLanguage)
  }
})

it('binds only a ready replica, invalidates retained page and WebMCP calls on session change, and survives API rejection', async () => {
  const registered = new Map<string, (input: unknown) => Promise<unknown>>()
  const signals: AbortSignal[] = []
  const registerTool = vi.fn(
    (
      tool: { name: string; execute: (input: unknown) => Promise<unknown> },
      options: { signal: AbortSignal }
    ) => {
      registered.set(tool.name, tool.execute)
      signals.push(options.signal)
    }
  )
  Object.defineProperty(document, 'modelContext', {
    configurable: true,
    value: { registerTool },
  })
  const store = makeStoryStore()
  store.dispatch(setToken(null))
  const stop = bindAgentSession(store, openTransactionList)
  expect(window.zerroAgent).toBeUndefined()
  store.dispatch(setToken('fixture-session-one'))
  const first = window.zerroAgent!
  expect(first.listTools().length).toBeGreaterThan(1)
  expect([...registered.keys()]).toEqual(
    first.listTools().map(tool => tool.name)
  )
  const call = registered.get('get_accounts')!
  const deferred = Promise.resolve().then(() => call({}))
  expect(first.callTool('get_accounts', { limit: 1 })).toMatchObject({
    ok: true,
    status: 'read-only',
  })
  store.dispatch(setToken(null))
  expect(signals.every(signal => signal.aborted)).toBe(true)
  expect(window.zerroAgent).toBeUndefined()
  expect(first.listTools()).toEqual([])
  expect(await deferred).toMatchObject({ error: { code: 'stale' } })
  registerTool.mockImplementationOnce(() => {
    throw Error('unsupported')
  })
  store.dispatch(setToken('fixture-session-two'))
  expect(first.callTool('get_accounts', {})).toMatchObject({
    error: { code: 'stale' },
  })
  expect(window.zerroAgent!.callTool('get_accounts', {})).toMatchObject({
    ok: true,
  })
  stop()
  expect(window.zerroAgent).toBeUndefined()
})

it('provides discovery without WebMCP and keeps tokens outside responses', () => {
  const store = makeStoryStore()
  store.dispatch(setToken('private-fixture-session'))
  const stop = bindAgentSession(store, openTransactionList)
  const api = window.zerroAgent!
  expect(Object.keys(api)).toEqual(['listTools', 'callTool'])
  expect(
    JSON.stringify([api.listTools(), api.callTool('get_accounts', {})])
  ).not.toContain('private-fixture-session')
  stop()
})
