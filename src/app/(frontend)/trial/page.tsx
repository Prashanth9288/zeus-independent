import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import React from 'react'

import { TRIAL_DESCRIPTION, TRIAL_HTML, TRIAL_TITLE, trialOn } from './content'

// A-2.2: the trial page as the app normally answers (text/html). The store passes such an answer on as it is.
// It answers "not found" unless ZI_PROXY_TRIAL=1.
export const dynamic = 'force-dynamic'

export async function generateMetadata(): Promise<Metadata> {
  return { title: TRIAL_TITLE, description: TRIAL_DESCRIPTION, robots: { index: false, follow: false } }
}

export default function TrialPage() {
  if (!trialOn()) notFound()
  return <div dangerouslySetInnerHTML={{ __html: TRIAL_HTML }} />
}
