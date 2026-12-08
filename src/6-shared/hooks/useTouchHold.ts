import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  type TouchEvent,
} from 'react'

/** One stationary finger; scrolling, extra touches and unmounting cancel the hold. */
export function useTouchHold(onHold: (event: TouchEvent) => void, delay = 500) {
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const origin = useRef<{ x: number; y: number } | null>(null)
  const callback = useRef(onHold)
  useLayoutEffect(() => {
    callback.current = onHold
  }, [onHold])
  useEffect(() => () => clearTimeout(timer.current), [])

  return useMemo(() => {
    const cancel = () => {
      clearTimeout(timer.current)
      origin.current = null
    }
    const handlers = {
      onTouchStart(event: TouchEvent) {
        cancel()
        if (event.touches.length !== 1) return
        const touch = event.touches[0]
        origin.current = { x: touch.clientX, y: touch.clientY }
        timer.current = setTimeout(() => callback.current(event), delay)
      },
      onTouchMove(event: TouchEvent) {
        const start = origin.current
        if (!start) return
        const touch = event.touches[0]
        if (
          event.touches.length !== 1 ||
          Math.hypot(touch.clientX - start.x, touch.clientY - start.y) > 10
        )
          cancel()
      },
      onTouchEnd: cancel,
      onTouchCancel: cancel,
    }
    return { handlers, cancel }
  }, [delay])
}
