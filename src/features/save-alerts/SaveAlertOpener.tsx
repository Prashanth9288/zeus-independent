'use client'

import { useId, useState } from 'react'

import { SaveAlertForm } from './SaveAlertForm'

// B-6.6 (PUB-15): the button in our enquiry blocks that opens the save form in place. The form is drawn only after the
// click, so the page's HTML and its first paint are unchanged and nothing is sent until the visitor fills it in.
export function SaveAlertOpener({ watch }: { watch: string }) {
  const [open, setOpen] = useState(false)
  const formId = `${useId()}-save-alert`
  return (
    <div>
      <button
        type="button"
        className="zi-button"
        aria-expanded={open}
        aria-controls={open ? formId : undefined}
        onClick={() => setOpen((value) => !value)}
      >
        {open ? 'Close the alert form' : 'Alert me when the market note changes'}
      </button>
      {open ? <SaveAlertForm watch={watch} id={formId} /> : null}
    </div>
  )
}
