import { EnquiryButtons, SellButton } from '@/features/enquiry'
import { PhotoCredit } from '@/features/legal'
import type { WatchPage } from '@/server/queries'

// B-1.4 stand-in (contract C7): Person A's watch route calls getWatchPage() and renders this with its result.
// B-2.6 fills it in (detail sheet, specs, value chart, zi_open_watch); the name and props never change.
export function WatchDetail({ page }: { page: WatchPage }) {
  const { brand, watch, photos } = page
  return (
    <article>
      <h1>
        {brand.name} {watch.title}
      </h1>
      {watch.reference ? <p>Reference {watch.reference}</p> : null}
      {photos.map((p) => (
        <PhotoCredit key={p.url} credit={p.credit} sourceUrl={p.sourceUrl} watchHandle={watch.handle} />
      ))}
      <EnquiryButtons watch={watch} />
      <SellButton watch={watch} />
    </article>
  )
}
