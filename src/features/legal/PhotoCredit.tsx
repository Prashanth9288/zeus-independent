'use client'

import { useLanguage } from '@/components/ui/language'
import { isWebLink } from '@/domain/rules/web-link'
import { takedownUrl } from '@/domain/whatsapp/links'

import { legalStrings } from './strings'

// B-1.4 stand-in (contract C7, rule R9): the line under every photo, on Person A's brand cards and on the watch
// page. B-2.8 fills it in; the name and props never change. Callers never pass a photo that was taken down.
// The source is a link only when it is a web link (isWebLink); a data: or javascript: address is never linked.
// B-6.11: a browser block, so its words follow the page's language (useLanguage()) with no new prop.
export function PhotoCredit({ credit, sourceUrl, watchHandle }: { credit: string; sourceUrl: string; watchHandle: string }) {
  const t = legalStrings(useLanguage())
  return (
    <p>
      {t.photo}
      {credit} ·{' '}
      {isWebLink(sourceUrl) ? (
        <>
          <a className="zi-link" href={sourceUrl} target="_blank" rel="noopener noreferrer nofollow">
            {t.source}
          </a>{' '}
          ·{' '}
        </>
      ) : null}
      <a className="zi-link" href={takedownUrl(watchHandle, sourceUrl)} target="_blank" rel="noopener noreferrer">
        {t.removePhoto}
      </a>
    </p>
  )
}
