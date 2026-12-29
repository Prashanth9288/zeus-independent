import { isWebLink } from '@/domain/rules/web-link'
import { takedownUrl } from '@/domain/whatsapp/links'

// B-1.4 stand-in (contract C7, rule R9): the line under every photo, on Person A's brand cards and on the watch
// page. B-2.8 fills it in; the name and props never change. Callers never pass a photo that was taken down.
// The source is a link only when it is a web link (isWebLink); a data: or javascript: address is never linked.
export function PhotoCredit({ credit, sourceUrl, watchHandle }: { credit: string; sourceUrl: string; watchHandle: string }) {
  return (
    <p>
      Photo: {credit} ·{' '}
      {isWebLink(sourceUrl) ? (
        <>
          <a className="zi-link" href={sourceUrl} target="_blank" rel="noopener noreferrer nofollow">
            source
          </a>{' '}
          ·{' '}
        </>
      ) : null}
      <a className="zi-link" href={takedownUrl(watchHandle, sourceUrl)} target="_blank" rel="noopener noreferrer">
        Ask us to remove it
      </a>
    </p>
  )
}
