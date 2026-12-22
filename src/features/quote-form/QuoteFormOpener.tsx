'use client'

import { useId, useState } from 'react'

import { QuoteForm } from './QuoteForm'

// B-6.12 (LEAD-4): the button beside "Get a quote" that opens the form in place. The form is drawn only after the
// click, so the page's HTML and its first paint are unchanged and nothing is sent until the visitor fills it in.
export function QuoteFormOpener({ watch }: { watch: string }) {
  const [open, setOpen] = useState(false)
  const formId = `${useId()}-quote-form`
  return (
    <div>
      <button
        type="button"
        className="zi-button"
        aria-expanded={open}
        aria-controls={open ? formId : undefined}
        onClick={() => setOpen((value) => !value)}
      >
        {open ? 'Close the quote form' : 'No WhatsApp? Send a quote request'}
      </button>
      {open ? <QuoteForm watch={watch} id={formId} /> : null}
    </div>
  )
}
