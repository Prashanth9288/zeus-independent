import Link from 'next/link'

import { brandPath, hubPath } from '@/lib/seo/paths'

// The way back from a watch: all brands, then its brand. The pop-up leaves it out, because it already lies over the
// brand page and its Close button goes back there.
export function Breadcrumb({
  brand,
  title,
}: {
  brand: { handle: string; name: string }
  title: string
}) {
  const back = [
    { href: hubPath(), name: 'All brands' },
    { href: brandPath(brand.handle), name: brand.name },
  ]
  return (
    <nav aria-label="Breadcrumb" className="zi:text-sm zi:[.zi-sheet_&]:hidden">
      <ol className="zi:m-0 zi:flex zi:list-none zi:flex-wrap zi:items-center zi:gap-x-2 zi:p-0">
        {back.map(({ href, name }) => (
          <li key={href} className="zi:flex zi:items-center zi:gap-x-2">
            {/* The padding makes the link at least 24px high for a thumb (WCAG 2.2, target size). */}
            <Link className="zi-link zi:inline-block zi:py-1" href={href}>
              {name}
            </Link>
            <span aria-hidden="true" className="zi-text-muted">
              /
            </span>
          </li>
        ))}
        <li aria-current="page" className="zi-text-muted">
          {title}
        </li>
      </ol>
    </nav>
  )
}
