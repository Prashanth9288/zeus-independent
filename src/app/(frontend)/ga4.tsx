// Contract C14 (team/contracts/widgets.md): the layout loads gtag.js, and only when a measurement ID is set (the owner
// creates it, AP-21). Leave it unset if the Shopify theme around these pages already loads Google Analytics (A-2.2
// finds out), or every visit is counted twice.
import React from 'react'

// The same shape track() accepts, so nothing else can reach the script.
const GA4_ID = /^G-[A-Z0-9]{4,20}$/

/** Runs while the page is read, before any event, so events are queued in order until gtag.js arrives. */
export const ga4Snippet = (id: string): string =>
  `window.dataLayer=window.dataLayer||[];window.gtag=function(){window.dataLayer.push(arguments)};` +
  `window.gtag('js',new Date());window.gtag('config','${id}');`

export function Ga4({ id }: { id: string | undefined }) {
  if (!id || !GA4_ID.test(id)) return null
  return (
    <>
      <script dangerouslySetInnerHTML={{ __html: ga4Snippet(id) }} />
      <script async src={`https://www.googletagmanager.com/gtag/js?id=${id}`} />
    </>
  )
}
