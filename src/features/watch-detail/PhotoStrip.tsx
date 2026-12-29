'use client'

import { type ReactNode, useEffect, useRef, useState } from 'react'

import { Button } from '@/components/ui/button'

// The moving part of the gallery. The photos themselves come from the server as children (PhotoGallery), in a strip the
// browser scrolls by itself: a finger, a trackpad and the arrow keys work before this script has loaded. The script adds
// the count and the two buttons.

/** How long the strip must be still before the count follows a swipe. */
const AT_REST_MS = 120

const ROUND = 'zi:size-11 zi:min-h-0 zi:p-0'

function Chevron({ d }: { d: string }) {
  return (
    <svg
      aria-hidden="true"
      width="18"
      height="18"
      viewBox="0 0 18 18"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
    >
      <path d={d} />
    </svg>
  )
}

export function PhotoStrip({
  label,
  count,
  children,
}: {
  label: string
  count: number
  children: ReactNode
}) {
  const strip = useRef<HTMLDivElement>(null)
  const rest = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const [at, setAt] = useState(0)
  const several = count > 1

  useEffect(() => () => clearTimeout(rest.current), [])

  const slides = () => [...(strip.current?.children ?? [])] as HTMLElement[]

  // The style of the strip makes this move smoothly, or at once for a visitor who asked for less motion.
  const go = (step: 1 | -1) => {
    const to = (at + step + count) % count
    const slide = slides()[to]
    if (!strip.current || !slide) return
    strip.current.scrollLeft = slide.offsetLeft
    setAt(to)
  }

  // A swipe: the count follows once the strip is still. Read on the way, it would jump back while a button's own move is
  // still going on, and a screen reader would hear every photo passed.
  const settle = () => {
    clearTimeout(rest.current)
    rest.current = setTimeout(() => {
      if (!strip.current) return
      const { scrollLeft, scrollWidth, clientWidth } = strip.current
      // At the end of the strip the last photo is shown, though it stops short of the left edge.
      const end = scrollWidth - clientWidth
      const away = slides().map((slide) => Math.abs(slide.offsetLeft - scrollLeft))
      setAt(end > 0 && scrollLeft >= end - 1 ? count - 1 : away.indexOf(Math.min(...away)))
    }, AT_REST_MS)
  }

  return (
    <div className="zi:w-full zi:max-w-2xl zi:min-w-0">
      <div
        ref={strip}
        role="group"
        aria-label={label}
        tabIndex={several ? 0 : undefined}
        onScroll={several ? settle : undefined}
        className="zi:relative zi:flex zi:gap-3 zi:snap-x zi:snap-mandatory zi:overflow-x-auto zi:overscroll-x-contain zi:scroll-smooth zi:[scrollbar-width:none] zi:focus-visible:outline-3 zi:focus-visible:outline-offset-2 zi:focus-visible:outline-ring zi:motion-reduce:scroll-auto"
      >
        {children}
      </div>
      {several ? (
        <div className="zi:mt-3 zi:flex zi:items-center zi:justify-between zi:gap-3">
          <p aria-live="polite" className="zi:m-0 zi:text-sm zi:tabular-nums">
            <span className="zi-sr-only">Photo </span>
            <span>
              {at + 1} of {count}
            </span>
          </p>
          <div className="zi:flex zi:gap-2">
            <Button
              variant="outline"
              className={ROUND}
              aria-label="Previous photo"
              onClick={() => go(-1)}
            >
              <Chevron d="M11 4 6 9l5 5" />
            </Button>
            <Button
              variant="outline"
              className={ROUND}
              aria-label="Next photo"
              onClick={() => go(1)}
            >
              <Chevron d="m7 4 5 5-5 5" />
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  )
}
