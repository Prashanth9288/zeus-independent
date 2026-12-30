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
  const [allInView, setAllInView] = useState(false)
  const several = count > 1 && !allInView

  useEffect(() => () => clearTimeout(rest.current), [])

  // A low, wide screen can show every photo at once. Then nothing can move, and the count and the buttons go.
  useEffect(() => {
    const box = strip.current
    if (!box || count < 2 || typeof ResizeObserver === 'undefined') return
    const watcher = new ResizeObserver(() => setAllInView(box.scrollWidth - box.clientWidth <= 1))
    watcher.observe(box)
    return () => watcher.disconnect()
  }, [count])

  const slides = () => [...(strip.current?.children ?? [])] as HTMLElement[]

  // Where the strip stops for each photo. Several photos can be in view at its end: they share the last stop.
  const stops = () => {
    const end = strip.current ? strip.current.scrollWidth - strip.current.clientWidth : 0
    return slides().map((slide) => (end > 0 ? Math.min(slide.offsetLeft, end) : slide.offsetLeft))
  }

  // One press goes to the next stop, so it always moves the strip; after the last stop comes the first. The style of the
  // strip makes this move smoothly, or at once for a visitor who asked for less motion.
  const go = (step: 1 | -1) => {
    const all = stops()
    if (!strip.current || all.length === 0) return
    const here = all[at]
    const wanted =
      step === 1 ? all.find((stop) => stop > here + 1) : all.filter((stop) => stop < here - 1).pop()
    const stop = wanted ?? (step === 1 ? all[0] : all[all.length - 1])
    strip.current.scrollLeft = stop
    setAt(stop >= all[all.length - 1] - 1 ? count - 1 : all.indexOf(stop))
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
