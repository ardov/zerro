import type { z } from 'zod'
import type { TDataEntityKey } from '@/6-shared/types'
import { dataValueType, referencesFrom } from '@/zerro-core/replica'
import { wireSchemas } from './schemas'

export type TFieldWarning = {
  entity: TDataEntityKey
  field: string
  reason:
    'missing_field' | 'invalid_type' | 'invalid_value' | 'missing_reference'
  expected: string
  actual: string
}

export function inspectRowFields(
  entity: TDataEntityKey,
  row: unknown,
  visit: (warning: TFieldWarning) => void
) {
  const schema = wireSchemas[entity]
  const parsed = schema.safeParse(row)
  if (parsed.success) return
  for (const issue of parsed.error.issues) {
    const [field] = issue.path
    if (typeof field !== 'string' || !Object.hasOwn(schema.shape, field))
      continue
    // Core checks these against the complete target collection and its null policy.
    if (referencesFrom(entity).some(ref => ref.field === field)) continue
    let value: unknown = row
    let present = true
    for (const key of issue.path) {
      present =
        value !== null && typeof value === 'object' && Object.hasOwn(value, key)
      value = present ? Reflect.get(value as object, key) : undefined
    }
    const expected = expectedType(issue)
    const actual = dataValueType(value)
    const reason = !present
      ? 'missing_field'
      : expected && expected !== actual
        ? 'invalid_type'
        : 'invalid_value'
    visit({
      entity,
      field,
      reason,
      expected: expected ?? 'schema constraint',
      actual,
    })
  }
}

function expectedType(issue: z.core.$ZodIssue): string | undefined {
  if (issue.code === 'invalid_type') return issue.expected
  if (issue.code === 'invalid_union') {
    const types = issue.errors.flat().map(expectedType)
    if (types.length && types.every(type => type !== undefined))
      return [...new Set(types)].join('|')
  }
}
