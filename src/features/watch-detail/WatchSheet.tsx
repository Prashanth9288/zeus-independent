'use client'

import { type KeyboardEvent, type ReactNode, useEffect, useRef } from 'react'

import { Button } from '@/components/ui/button'
import { useLanguage } from '@/components/ui/language'

import { watchStrings } from './strings'

// B-2.6 (PRD PUB-4): the detail sheet that opens over the brand page. It shows the watch page (WatchDetail, passed as
// children and rendered on the server) and puts the watch's own address in the address bar, so the address can be
// shared and reloaded.
//
// Two ways to use it (contract C7, team/contracts/widgets.md):
//  - From a client component that keeps the open state: pass onClose. The sheet adds ONE history entry for itself
//    (replaced, not added to, when it is switched to another watch); closing removes it and calls onClose.
//  - From a server page reached by navigating to the watch address (Next's intercepting route): leave out onClose
//    (a server page cannot pass a function). Closing then goes back in the browser history.
// The button, Escape and the browser's Back close it. While it is open, Tab stays inside it and the page behind does
// not scroll; closing puts the focus back where it was.

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

export function WatchSheet({
  href,
  title,
  onClose,
  children,
}: {
  href: string
  title: string
  onClose?: () => void
  children: ReactNode
}) {
  const t = watchStrings(useLanguage())
  const pushed = useRef(false)
  const closed = useRef(false)
  const dialog = useRef<HTMLDivElement>(null)
  const closeButton = useRef<HTMLButtonElement>(null)
  const opener = useRef<Element | null>(null)
  const onCloseRef = useRef(onClose)
  useEffect(() => {
    onCloseRef.current = onClose
  }, [onClose])

  const restoreFocus = () => {
    const back = opener.current
    if (back instanceof HTMLElement && back.isConnected) back.focus()
  }

  const close = useRef(() => {
    if (closed.current) return
    closed.current = true
    // The sheet added at most one history entry; going back removes it. Without onClose the sheet was reached by
    // navigation, so going back is how it closes.
    if (pushed.current || !onCloseRef.current) window.history.back()
    onCloseRef.current?.()
    restoreFocus()
  })

  // Opening: remember where the focus was, move it into the sheet, stop the page behind from scrolling.
  useEffect(() => {
    opener.current = document.activeElement
    closeButton.current?.focus()
    const overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = overflow
      restoreFocus()
    }
  }, [])

  // The address bar: the watch's address, in one history entry however often the sheet switches watch.
  useEffect(() => {
    closed.current = false
    if (window.location.pathname === href) return
    if (pushed.current) window.history.replaceState({ ziWatchSheet: href }, '', href)
    else {
      window.history.pushState({ ziWatchSheet: href }, '', href)
      pushed.current = true
    }
  }, [href])

  useEffect(() => {
    const onPop = () => {
      // Back pressed in the browser: the address has already changed; only the page needs telling.
      if (closed.current) return
      closed.current = true
      onCloseRef.current?.()
    }
    const onKey = (event: globalThis.KeyboardEvent) => {
      // An Escape a control inside the sheet already handled (a menu, a nested dialog) is not for the sheet.
      if (event.key === 'Escape' && !event.defaultPrevented) close.current()
    }
    window.addEventListener('popstate', onPop)
    document.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('popstate', onPop)
      document.removeEventListener('keydown', onKey)
    }
  }, [])

  // Tab and Shift+Tab go round the sheet's own controls, never to the page behind.
  const keepFocusInside = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Tab' || !dialog.current) return
    const items = [...dialog.current.querySelectorAll<HTMLElement>(FOCUSABLE)]
    if (items.length === 0) return
    const first = items[0]
    const last = items[items.length - 1]
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault()
      last.focus()
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault()
      first.focus()
    }
  }

  return (
    <div ref={dialog} role="dialog" aria-modal="true" aria-label={title} onKeyDown={keepFocusInside}>
      {/* React 19 passes ref as a prop, and Button spreads its props onto the <button>, so the focus ref still lands. */}
      <Button ref={closeButton} variant="outline" onClick={() => close.current()}>
        {t.close}
      </Button>
      {children}
    </div>
  )
}
