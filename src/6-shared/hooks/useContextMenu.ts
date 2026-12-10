import { useEffect, useMemo, useRef } from 'react'
import { useTouchHold } from './useTouchHold'

const cooldownAfterContextMenu = 800

const style: React.CSSProperties = {
  userSelect: 'none',
  WebkitTouchCallout: 'none',
  WebkitUserSelect: 'none',
}

/** On iOS this emulates a context menu with touch events; use the returned onClick handler too. */
export function useContextMenu(props: {
  onContextMenu?: (event: React.MouseEvent | React.TouchEvent) => void
  onClick?: (event: React.MouseEvent) => void
  threshold?: number
}) {
  const lastCalledContext = useRef(0)
  const hold = useTouchHold(event => {
    lastCalledContext.current = Date.now()
    props.onContextMenu?.(event)
  }, props.threshold || undefined)
  const contextMenuCb = useRef(props.onContextMenu)
  const onClickCb = useRef(props.onClick)
  useEffect(() => {
    contextMenuCb.current = props.onContextMenu
    onClickCb.current = props.onClick
  })

  const propsToPass = useMemo(() => {
    const iOS = isIOS()
    const touchDevice = isTouchDevice()
    if (!iOS) {
      return {
        onContextMenu: (event: React.MouseEvent) => {
          event.preventDefault()
          contextMenuCb.current?.(event)
        },
        onClick: (event: React.MouseEvent) => onClickCb.current?.(event),
        style: touchDevice ? style : undefined,
      }
    }

    const onContextMenu = (event: React.MouseEvent) => {
      hold.cancel()
      event.preventDefault()
      if (Date.now() - lastCalledContext.current < cooldownAfterContextMenu)
        return
      contextMenuCb.current?.(event)
    }

    const onClick = (event: React.MouseEvent) => {
      const diff = Date.now() - lastCalledContext.current
      if (diff < cooldownAfterContextMenu) return
      onClickCb.current?.(event)
    }

    return {
      ...hold.handlers,
      onContextMenu,
      onClick,
      style,
    }
  }, [hold])

  return propsToPass
}

// https://stackoverflow.com/a/9039885
function isIOS() {
  return (
    [
      'iPad Simulator',
      'iPhone Simulator',
      'iPod Simulator',
      'iPad',
      'iPhone',
      'iPod',
    ].includes(navigator.platform) ||
    // iPad on iOS 13 detection
    (navigator.userAgent.includes('Mac') && 'ontouchend' in document)
  )
}

function isTouchDevice() {
  return 'ontouchstart' in window || navigator.maxTouchPoints > 0
}
