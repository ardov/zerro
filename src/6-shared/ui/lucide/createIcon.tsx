import type { LucideIcon, LucideProps } from 'lucide-react'
import { cn } from '../shadcn/utils'

/** Use the standard pixel sizes for controls; decorative icons can override dimensions with className. */
export type TIconSize = 16 | 20 | 24

export type TIconProps = Omit<
  LucideProps,
  'size' | 'absoluteStrokeWidth' | 'strokeWidth'
> & {
  size?: TIconSize
  /** Announced name. Without it the icon stays `aria-hidden`, which is right
   * for one that only decorates a label already there. */
  titleAccess?: string
}

export function createIcon(Source: LucideIcon, displayName: string) {
  function Icon({ size = 20, className, titleAccess, ...props }: TIconProps) {
    return (
      <Source
        size={size}
        strokeWidth={1.5}
        aria-hidden={titleAccess ? undefined : true}
        role={titleAccess ? 'img' : undefined}
        className={cn(
          'shrink-0 [&_*]:[vector-effect:non-scaling-stroke]',
          className
        )}
        {...props}
      >
        {titleAccess ? <title>{titleAccess}</title> : null}
      </Source>
    )
  }
  Icon.displayName = displayName
  return Icon
}
