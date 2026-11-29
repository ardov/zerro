import { defineScreenInstances } from '@/6-shared/overlays'
import type { core } from '@/zerro-core/redux'

export const envelopeEditScreen =
  defineScreenInstances<core.envelopes.TEnvelopeId>('envelopeEdit')
export const useEditDialog = envelopeEditScreen.useOpen
