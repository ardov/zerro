import * as Sentry from '@sentry/browser'
import type { ErrorInfo } from 'react'
import type { TDataStore, TZmDiff, TDataEntityKey } from '@/6-shared/types'
import { appRelease, isProduction, sentryDSN } from '@/6-shared/config'

import { dataValueType, eachReferenceIssue } from '@/zerro-core/replica'
import { wireSchemas } from './api/zm-adapter/schemas'
import {
  inspectRowFields,
  type TFieldWarning,
} from './api/zm-adapter/fieldDiagnostics'

export function initSentry() {
  if (isProduction && sentryDSN) {
    Sentry.init({
      release: appRelease,
      dsn: sentryDSN,
      // Preserve the restrictive v10 defaults when using Sentry 11.
      dataCollection: {
        userInfo: false,
        cookies: false,
        httpHeaders: {
          request: { deny: ['forwarded', '-ip', 'remote-', 'via', '-user'] },
          response: { deny: ['forwarded', '-ip', 'remote-', 'via', '-user'] },
        },
        httpBodies: [],
        urlQueryParams: {
          deny: ['forwarded', '-ip', 'remote-', 'via', '-user'],
        },
        genAI: { inputs: false, outputs: false },
        databaseQueryData: false,
        queues: false,
        graphQL: { document: false, variables: false },
      },
    })
  }
}

/** Server error text can contain private data. Only report the stage and HTTP status. */
export function captureReloadFailure(
  stage: 'request' | 'unexpected',
  status?: number
) {
  if (!isProduction) return
  const code = status?.toString() ?? 'unknown'
  const suffix = status === undefined ? '' : ` (HTTP ${status})`
  Sentry.captureException(new Error(`Full reload failed: ${stage}${suffix}`), {
    fingerprint: ['zenmoney-reload', stage, code],
    tags: { source: 'Full reload', kind: stage, status: code },
  })
}

export function captureError(error: Error, errorInfo?: ErrorInfo) {
  if (!isProduction || !error) return

  // Recovery stores the display reason as text. Group its safe summary independently of row/list positions.
  const recovery =
    /^(Local|Full reload) (journal|outbox) recovery required: (\w+)\[\d+\]\.(\w+)(?:\[\d+\])? (references a missing entity|is missing \(expected \w+\)|has type \w+ \(expected [\w -]+\))$/.exec(
      error.message
    )
  if (recovery) {
    const [, source, kind, entity, field, problem] = recovery
    Sentry.captureException(error, {
      fingerprint: ['zenmoney-recovery', kind, entity, field, problem],
      tags: {
        entity,
        field,
        source,
        kind,
        reason: problem.startsWith('is missing')
          ? 'missing_field'
          : problem.startsWith('has type')
            ? 'invalid_type'
            : 'missing_reference',
      },
    })
    return
  }

  if (errorInfo) {
    Sentry.withScope(scope => {
      // @ts-expect-error errorInfo doesn't match the Extras type
      scope.setExtras(errorInfo)
      Sentry.captureException(error)
    })
  } else {
    Sentry.captureException(error)
  }
}

type TDataSource = 'local' | 'full-reload' | 'pull' | 'push' | 'wire'
const reported = new Set<string>()
const entities = Object.keys(wireSchemas) as TDataEntityKey[]

function captureFieldWarnings(
  source: TDataSource,
  inspect: (visit: (warning: TFieldWarning) => void) => void
) {
  if (!isProduction) return
  try {
    const counts = new Map<string, { warning: TFieldWarning; count: number }>()
    inspect(warning => {
      const key = [
        source,
        warning.entity,
        warning.field,
        warning.reason,
        warning.expected,
        warning.actual,
      ].join(':')
      if (reported.has(key)) return
      const entry = counts.get(key)
      if (entry) entry.count++
      else counts.set(key, { warning, count: 1 })
    })
    for (const [key, { warning, count }] of counts) {
      const { entity, field, reason, expected, actual } = warning
      Sentry.captureMessage(`Zenmoney ${entity}.${field}: ${reason}`, {
        level: 'warning',
        fingerprint: [
          'zenmoney-field',
          entity,
          field,
          reason,
          expected,
          actual,
        ],
        tags: { entity, field, reason, expected, actual, source },
        extra: { count },
      })
      reported.add(key)
    }
  } catch {
    // Diagnostics are observational, including when an SDK or malformed row throws.
  }
}

export function captureDataWarnings(
  store: TDataStore,
  source: Exclude<TDataSource, 'wire'>,
  previous?: TDataStore
) {
  captureFieldWarnings(source, visit => {
    for (const entity of entities) {
      if (previous?.[entity] === store[entity]) continue
      for (const [id, row] of Object.entries(store[entity])) {
        if (
          previous &&
          (previous[entity] as Record<string, unknown>)[id] === row
        )
          continue
        inspectRowFields(entity, row, visit)
      }
    }
    eachReferenceIssue(
      store,
      ({ reference, actual, expected, reason }) => {
        if (
          reason === 'missing_reference' &&
          reference.from === 'budget' &&
          reference.to === 'tag'
        )
          return
        visit({
          entity: reference.from,
          field: reference.field,
          actual,
          expected,
          reason,
        })
      },
      { previous, includeCompatible: true }
    )
  })
}

// Conversion multiplies these timestamps by 1000, which can erase the original JSON type.
export function captureWireTimestampWarnings(diff: TZmDiff) {
  captureFieldWarnings('wire', visit => {
    for (const entity of entities) {
      if (entity === 'country') continue
      const fields =
        entity === 'user'
          ? ['changed', 'paidTill']
          : entity === 'transaction'
            ? ['changed', 'created']
            : ['changed']
      for (const row of diff[entity] ?? []) {
        if (!row || typeof row !== 'object') continue
        for (const field of fields) {
          if (!Object.hasOwn(row, field)) continue
          const actual = dataValueType(Reflect.get(row, field))
          if (actual === 'number') continue
          visit({
            entity,
            field,
            actual,
            expected: 'number',
            reason: 'invalid_type',
          })
        }
      }
    }
  })
}
