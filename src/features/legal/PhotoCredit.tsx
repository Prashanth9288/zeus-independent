import { takedownUrl } from '@/domain/whatsapp/links'

// B-1.4 stand-in (contract C7, rule R9): the line under every photo, on Person A's brand cards and on the watch
// page. B-2.8 fills it in; the name and props never change. Callers never pass a photo that was taken down.
export function PhotoCredit({ credit, sourceUrl, watchHandle }: { credit: string; sourceUrl: string; watchHandle: string }) {
  return (
    <p>
      Photo: {credit} ·{' '}
      <a href={sourceUrl} target="_blank" rel="noopener noreferrer nofollow">
        source
      </a>{' '}
      ·{' '}
      <a href={takedownUrl(watchHandle, sourceUrl)} target="_blank" rel="noopener noreferrer">
        Ask us to remove it
      </a>
    </p>
  )
}
