import { useCallback, useState } from 'react'

/** Keeps closed Screen instances rendered until they report the end of their
 * exit animation. New instances join after the retained ones, in the order
 * given. */
export function useRetainedInstances<T extends { id: string }>(
  instances: readonly T[]
) {
  const [rendered, setRendered] = useState(instances)
  const additions = instances.filter(
    instance => !rendered.some(old => old.id === instance.id)
  )
  if (additions.length) setRendered([...rendered, ...additions])
  const exited = useCallback(
    (id: string) =>
      setRendered(previous => previous.filter(instance => instance.id !== id)),
    []
  )
  return [rendered, exited] as const
}
