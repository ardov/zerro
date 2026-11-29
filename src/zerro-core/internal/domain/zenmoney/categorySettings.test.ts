import { describe, expect, it } from 'vitest'
import {
  makeStore,
  makeTag,
  makeTransaction,
} from '../../../support/testing/zenmoneyTestData'
import { categoryArchivePatch, categoryRemovalPatch } from './categorySettings'

const parent = makeTag({ id: 'parent' })
const child = makeTag({ id: 'child', parent: parent.id })
const data = makeStore({
  tag: { parent, child, other: makeTag({ id: 'other' }) },
  transaction: {
    combined: makeTransaction({
      outcome: 5,
      id: 'combined',
      tag: ['other', 'child', 'parent'],
    }),
    single: makeTransaction({ outcome: 5, id: 'single', tag: ['child'] }),
    deleted: makeTransaction({
      outcome: 5,
      id: 'deleted',
      tag: ['child'],
      deleted: true,
    }),
  },
})

describe('category settings', () => {
  it('counts active transactions once and replaces any position, preserving other categories', () => {
    expect(categoryRemovalPatch(data, 'child', 'parent').transaction).toEqual([
      { id: 'combined', tag: ['other', 'parent'] },
      { id: 'single', tag: ['parent'] },
    ])
  })
  it('promotes children and uses the normal deletion cascade when no replacement is chosen', () => {
    expect(categoryRemovalPatch(data, 'parent', null)).toEqual({
      tag: [{ id: 'child', parent: null }],
      transaction: [],
      deletion: [{ object: 'tag', id: 'parent' }],
    })
    for (const id of ['missing', 'child'])
      expect(categoryRemovalPatch(data, 'child', id)).toEqual({})
  })
  it('archives children with their parent and restores the parent of a restored child', () => {
    expect(categoryArchivePatch(data.tag, parent, 'archive').tag).toEqual([
      { id: 'parent', archive: true },
    ])
    expect(
      categoryArchivePatch(data.tag, parent, 'archiveWithChildren').tag
    ).toEqual([
      { id: 'parent', archive: true },
      { id: 'child', archive: true },
    ])
    const tags = {
      parent: { ...parent, archive: true },
      child: { ...child, archive: true },
    }
    expect(categoryArchivePatch(tags, tags.child, 'restore').tag).toEqual([
      { id: 'parent', archive: false },
      { id: 'child', archive: false },
    ])
  })
})
