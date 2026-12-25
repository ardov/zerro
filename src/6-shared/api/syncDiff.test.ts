import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  makeInstrument,
  makeTag,
} from '@/zerro-core/support/testing/zenmoneyTestData'
import { fetchDictionary } from './syncDiff'
import { fakeToken } from './zenmoney/fetchDiff'

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const signal = new AbortController().signal
const cursor = 1_800_000_000_000
const serverTimestamp = 1_800_000_015
const tag = makeTag({ id: 'food', parent: 'needs', changed: 123 })
const country = { id: 1, title: 'Country', currency: 3, domain: null }

function respond(body: unknown) {
  const fetchMock = vi
    .fn()
    .mockResolvedValue(new Response(JSON.stringify(body)))
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

describe('fetchDictionary', () => {
  it('uses the selected endpoint and overlapping cursor without consuming incidental changes', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(cursor + 20_000)
    const fetchMock = respond({
      serverTimestamp,
      tag: [tag],
      transaction: [{ id: 'unrelated' }],
      deletion: [{ id: 'other', object: 'tag', stamp: 10, user: 1 }],
    })
    const result = await fetchDictionary('token', 'app', 'tag', cursor, signal)
    const [url, request] = fetchMock.mock.calls[0]
    expect(url).toBe('https://api.zenmoney.app/v8/diff/')
    expect(request.signal).toBe(signal)
    expect(request.headers.Authorization).toBe('Bearer token')
    expect(JSON.parse(request.body)).toEqual({
      currentClientTimestamp: 1_800_000_020,
      serverTimestamp: 1_799_999_999,
      forceFetch: ['tag'],
    })
    expect(result).toEqual({
      serverTimestamp: cursor,
      tag: [{ ...tag, changed: 123_000 }],
    })
  })

  it('accepts a country without a changed field and a valid empty collection', async () => {
    respond({ serverTimestamp, country: [country] })
    await expect(
      fetchDictionary('token', 'ru', 'country', cursor, signal)
    ).resolves.toStrictEqual({
      serverTimestamp: cursor,
      country: [country],
    })
    respond({ serverTimestamp, company: [] })
    await expect(
      fetchDictionary('token', 'ru', 'company', cursor, signal)
    ).resolves.toStrictEqual({
      serverTimestamp: cursor,
      company: [],
    })
  })

  it.each([
    ['missing', { serverTimestamp }],
    ['invalid timestamp', { serverTimestamp: 0, tag: [tag] }],
    ['malformed', { serverTimestamp, tag: [{ id: 'a' }] }],
    ['duplicate', { serverTimestamp, tag: [tag, tag] }],
    ['unsafe ID', { serverTimestamp, tag: [{ ...tag, id: '__proto__' }] }],
    [
      'unsafe parent',
      { serverTimestamp, tag: [{ ...tag, parent: 'constructor' }] },
    ],
    [
      'conflicting deletion',
      {
        serverTimestamp,
        tag: [tag],
        deletion: [{ object: 'tag', id: tag.id }],
      },
    ],
  ])('rejects a %s response', async (_, body) => {
    respond(body)
    await expect(
      fetchDictionary('token', 'ru', 'tag', cursor, signal)
    ).rejects.toMatchObject({ status: 200 })
  })

  it('rejects a bad numerical ID before conversion', async () => {
    respond({
      serverTimestamp,
      instrument: [makeInstrument({ id: -1, changed: 123 })],
    })
    await expect(
      fetchDictionary('token', 'ru', 'instrument', cursor, signal)
    ).rejects.toMatchObject({ status: 200 })
  })

  it('preserves rate limits without exposing API error details', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ error: { details: 'private' } }), {
          status: 429,
          headers: { 'Retry-After': '8' },
        })
      )
    )
    await expect(
      fetchDictionary('token', 'ru', 'country', cursor, signal)
    ).rejects.toMatchObject({
      message: expect.not.stringContaining('private'),
      status: 429,
      retryAfterMs: 8_000,
    })
  })

  it('never sends a full pull or uses a demo token', async () => {
    const fetchMock = respond({})
    await expect(
      fetchDictionary('token', 'ru', 'country', 0, signal)
    ).rejects.toThrow()
    await expect(
      fetchDictionary(fakeToken, 'ru', 'country', cursor, signal)
    ).rejects.toThrow()
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
