import type { WatchPage } from '@/server/queries'

export const MAX_COMPARE = 3

// B-1.4 stand-in (contract C7): Person A's compare route loads each watch with getWatchPage() and renders this.
// B-6.9 fills it in (specs side by side, a fourth watch refused); the name and props never change.
export function Compare({ watches }: { watches: WatchPage[] }) {
  return (
    <ul>
      {watches.slice(0, MAX_COMPARE).map(({ brand, watch }) => (
        <li key={watch.handle}>
          {brand.name} {watch.title}
        </li>
      ))}
    </ul>
  )
}
