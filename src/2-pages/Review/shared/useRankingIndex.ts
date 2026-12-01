import { useState } from 'react'

export function useRankingIndex(count: number) {
  const [position, setPosition] = useState(0)
  const last = Math.max(0, count - 1)
  const index = Math.min(position, last)
  if (position !== index) setPosition(index)

  return {
    index,
    previous: () => setPosition(Math.max(0, index - 1)),
    next: () => setPosition(Math.min(index + 1, last)),
  }
}
