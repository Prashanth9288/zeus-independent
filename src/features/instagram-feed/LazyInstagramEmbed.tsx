'use client'

import { useEffect, useRef, useState } from 'react'

import { EMBED_HEIGHT, INSTAGRAM_EMBED_URL, NEAR_MARGIN } from './constants'

// B-2.7 (PRD PUB-11): Instagram's embed, loaded only when the block comes near the screen, so it never slows the first
// view. Until then (and in a browser that cannot tell when the block is near) only the reserved space is there, so
// the page does not jump when the embed arrives. The embed sits in a sandboxed frame: Instagram's own page, none of
// its scripts in ours.
export function LazyInstagramEmbed() {
  const box = useRef<HTMLDivElement>(null)
  const [near, setNear] = useState(false)

  useEffect(() => {
    const target = box.current
    if (!target || typeof window.IntersectionObserver !== 'function') return
    const observer = new window.IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setNear(true)
          observer.disconnect()
        }
      },
      { rootMargin: NEAR_MARGIN },
    )
    observer.observe(target)
    return () => observer.disconnect()
  }, [])

  return (
    <div ref={box} data-testid="instagram-placeholder" style={{ minHeight: EMBED_HEIGHT }}>
      {near ? (
        <iframe
          src={INSTAGRAM_EMBED_URL}
          title="Zeus Kicks on Instagram"
          loading="lazy"
          sandbox="allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox"
          referrerPolicy="strict-origin-when-cross-origin"
          style={{ display: 'block', width: '100%', maxWidth: 540, height: EMBED_HEIGHT, border: 0, margin: '0 auto' }}
        />
      ) : null}
    </div>
  )
}
