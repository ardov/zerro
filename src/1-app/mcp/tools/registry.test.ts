import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import type { AppStore } from '@/store'
import { makeAgentHarness } from './testing'
import {
  makeAccount,
  makeStore,
  makeInstrument,
} from '@/zerro-core/support/testing/zenmoneyTestData'
import { getAccounts } from './accounts'
import { createRegistry, defineTool, resolveNamed } from './registry'

const fakeSecret = 'fixture-only-private-value'
function makeHost() {
  return makeAgentHarness(
    makeStore({
      instrument: {
        1: makeInstrument({ id: 1, shortTitle: 'EUR', rate: 2 }),
        2: makeInstrument({ id: 2, shortTitle: 'USD', rate: 1 }),
      },
      account: {
        a: makeAccount({
          id: 'a',
          title: 'Wallet',
          balance: 12,
          syncID: [fakeSecret],
        }),
        b: makeAccount({ id: 'b', title: 'Empty', balance: 0, instrument: 99 }),
        c: makeAccount({
          id: 'c',
          title: 'Other',
          balance: 10,
          instrument: 99,
        }),
      },
    })
  )
}
describe('agent discovery and account reads', () => {
  it('discovers schemas without reading the replica and returns detached results', () => {
    const unreadable = {
      getState() {
        throw new Error(fakeSecret)
      },
    } as unknown as AppStore
    const registry = createRegistry([getAccounts], { store: unreadable })
    const descriptors = registry.listTools()
    expect(descriptors[0]).toMatchObject({
      name: 'get_accounts',
      effect: 'read-only',
      inputSchema: { type: 'object', properties: { limit: { default: 25 } } },
    })
    const schema = descriptors[0].inputSchema
    const limit = schema.properties?.limit
    const ref = typeof limit === 'object' ? limit.$ref : undefined
    expect(schema.$defs?.[ref?.split('/').pop() ?? '']).toMatchObject({
      type: 'integer',
      maximum: 100,
    })
    descriptors[0].description = 'changed'
    expect(JSON.stringify(registry.listTools())).not.toMatch(
      /Wallet|fixture-only-private-value|"changed"/
    )
    const failure = registry.callTool('get_accounts', {})
    expect(failure).toMatchObject({
      ok: false,
      error: { code: 'internal', retry: expect.any(String) },
    })
    expect(JSON.stringify(failure)).not.toContain(fakeSecret)
  })
  it('flags duplicate account names even when the other account is on another page', () => {
    const host = makeAgentHarness(
      makeStore({
        account: {
          a: makeAccount({ id: 'a', title: 'Card' }),
          b: makeAccount({ id: 'b', title: 'CARD' }),
          c: makeAccount({ id: 'c', title: ' Card ', type: 'debt' }),
          d: makeAccount({ id: 'd', title: 'Other' }),
          e: makeAccount({ id: 'e', title: 'Other', type: 'debt' }),
        },
      })
    )
    const { callTool } = host.registry([getAccounts])
    expect(callTool('get_accounts', { limit: 1 })).toMatchObject({
      result: { items: [{ id: 'a', matchingNames: 2 }] },
      warnings: expect.arrayContaining([
        expect.stringContaining('distinguish'),
      ]),
    })
    expect(callTool('get_accounts', { offset: 2 })).toMatchObject({
      result: { items: [{ id: 'c' }, { id: 'd' }, { id: 'e' }] },
      warnings: [],
    })
  })

  it('labels currency, paginates and keeps zero distinct from a missing conversion', () => {
    const host = makeHost()
    const { callTool } = host.registry([getAccounts])
    const start = callTool('get_accounts', { limit: 1 })
    expect(start).toMatchObject({
      ok: true,
      status: 'read-only',
      result: {
        currency: 'USD',
        total: 3,
        nextOffset: 1,
        items: [{ id: 'a', balance: 24 }],
      },
      warnings: [],
    })
    expect(JSON.stringify(start)).not.toContain(fakeSecret)
    expect(callTool('get_accounts', { offset: 1 })).toMatchObject({
      result: { nextOffset: null, items: [{ balance: 0 }, { balance: null }] },
      warnings: [expect.any(String)],
    })
    expect(host.commands).toHaveLength(0)
    expect(callTool('get_accounts', { limit: 101 })).toMatchObject({
      error: { code: 'invalid_input' },
    })
    expect(callTool('missing', {})).toMatchObject({
      error: { code: 'not_found' },
    })
  })
  it('rejects deep and cyclic script input before parsing recursive rules', () => {
    const { callTool } = makeHost().registry([getAccounts])
    const cycle: { child?: unknown } = {}
    cycle.child = cycle
    let deep: unknown = 0
    for (let i = 0; i < 5000; i++) deep = { child: deep }
    for (const input of [cycle, deep])
      expect(callTool('get_accounts', input)).toMatchObject({
        ok: false,
        error: { code: 'invalid_input' },
      })
  })
  it('offers public disambiguation fields and prioritizes IDs and exact titles', () => {
    const rows = [
      { id: 'a', name: 'Card', secret: fakeSecret },
      { id: 'b', name: 'CARD', parentName: 'Bank' },
    ]
    const tool = defineTool(
      'resolve',
      'Resolve a test row',
      'read-only',
      z.object({ ref: z.string() }),
      ({ ref }) => ({ result: resolveNamed(ref, rows).id })
    )
    const { callTool } = makeHost().registry([tool])
    for (const ref of ['a', 'Card'])
      expect(callTool('resolve', { ref })).toMatchObject({ result: 'a' })
    const ambiguous = callTool('resolve', { ref: 'card' })
    expect(ambiguous).toMatchObject({
      error: {
        code: 'ambiguous',
        details: { candidates: [{ id: 'a' }, { id: 'b', parentName: 'Bank' }] },
      },
    })
    expect(JSON.stringify(ambiguous)).not.toContain(fakeSecret)
    expect(callTool('resolve', { ref: 'Car' })).toMatchObject({
      error: {
        code: 'not_found',
        details: { candidates: [{ id: 'a' }, { id: 'b' }] },
      },
    })
  })
})
