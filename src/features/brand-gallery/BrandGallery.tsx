// A-2.4 (PRD PUB-2, PUB-3, PUB-9): the brand page. In order: header with counts and the currency, search, collection
// pills, filters, the cards a page at a time, the approved legal lines (B-2.8), the Sell block, the Instagram feed and
// the trademark note. A server component: searching, filtering and paging are links and a plain form, answered by
// getBrandPage.
import Link from 'next/link'
import React from 'react'

import { Button } from '@/components/ui/button'
import { CurrencySwitcher } from '@/features/currency-switcher'
import { SellButton } from '@/features/enquiry'
import { EmptyState } from '@/features/hub'
import { InstagramFeed } from '@/features/instagram-feed'
import { LegalNotice, UnverifiedMarker } from '@/features/legal'
import type { BrandPage, BrandPageQuery } from '@/server/queries'

import { brandHref } from './query'
import { underRetailLine } from './under-retail'
import { WatchCardView } from './WatchCardView'

// The first row of cards is above the fold, so its photos are not held back.
const EAGER_CARDS = 4

const count = (n: number, one: string): string => `${n} ${one}${n === 1 ? '' : 's'}`

function Choice({ href, active, children }: { href: string; active: boolean; children: string }) {
  return (
    <Link
      href={href}
      scroll={false}
      aria-current={active ? 'true' : undefined}
      className={`zi:border zi:rounded-md zi:px-3 zi:py-2 zi:no-underline ${
        active ? 'zi:bg-primary zi:text-primary-foreground zi:border-ink' : 'zi:border-border zi:text-foreground'
      }`}
    >
      {children}
    </Link>
  )
}

export function BrandGallery({ page, query = {} }: { page: BrandPage; query?: BrandPageQuery }) {
  const { brand, collections, items, total } = page
  const { handle } = brand
  // A new choice starts at page 1 again.
  const choose = (change: Partial<BrandPageQuery>): string => brandHref(handle, { ...query, page: undefined, ...change })
  const pages = Math.max(1, Math.ceil(total / page.pageSize))
  const toPage = (number: number): string => brandHref(handle, { ...query, page: number })

  return (
    <div className="zi-container zi-stack">
      <header className="zi-stack">
        <h1 className="zi-heading">{brand.name}</h1>
        <p className="zi-text zi-text-muted">{[brand.country, brand.tier].filter(Boolean).join(' · ')}</p>
        <p className="zi-text">
          {count(brand.referenceCount, 'reference')}
          {collections.length > 0 ? ` · ${count(collections.length, 'collection')}` : ''}
        </p>
        {/* No field records that a story was checked against a source, so every story carries the marker. */}
        {brand.story ? (
          <p className="zi-text">
            {brand.story} <UnverifiedMarker />
          </p>
        ) : null}
        <CurrencySwitcher />
      </header>

      {brand.referenceCount === 0 ? (
        <EmptyState title="No watches are listed for this brand yet." />
      ) : (
        <>
          <form method="get" role="search" className="zi:flex zi:flex-wrap zi:items-end zi:gap-3">
            <label className="zi:flex zi:flex-col zi:gap-1 zi:text-sm">
              Search all references
              <input
                className="zi:border zi:border-border zi:rounded-md zi:bg-background zi:p-2"
                type="search"
                name="q"
                defaultValue={query.search ?? ''}
                maxLength={80}
              />
            </label>
            {query.collection ? <input type="hidden" name="collection" value={query.collection} /> : null}
            {query.audience ? <input type="hidden" name="for" value={query.audience} /> : null}
            {query.production ? <input type="hidden" name="status" value={query.production} /> : null}
            <Button type="submit">Search</Button>
          </form>

          {collections.length > 0 ? (
            <nav aria-label="Collections" className="zi:flex zi:flex-wrap zi:gap-2">
              <Choice href={choose({ collection: undefined })} active={!query.collection}>
                All
              </Choice>
              {collections.map((collection) => (
                <Choice
                  key={collection.handle}
                  href={choose({ collection: collection.handle })}
                  active={query.collection === collection.handle}
                >
                  {collection.name}
                </Choice>
              ))}
            </nav>
          ) : null}

          <nav aria-label="Filters" className="zi:flex zi:flex-wrap zi:gap-2">
            {(['ladies', 'men'] as const).map((audience) => (
              <Choice
                key={audience}
                href={choose({ audience: query.audience === audience ? undefined : audience })}
                active={query.audience === audience}
              >
                {audience === 'ladies' ? 'Ladies' : 'Men'}
              </Choice>
            ))}
            {(['in_production', 'discontinued'] as const).map((production) => (
              <Choice
                key={production}
                href={choose({ production: query.production === production ? undefined : production })}
                active={query.production === production}
              >
                {production === 'in_production' ? 'In production' : 'Discontinued'}
              </Choice>
            ))}
          </nav>

          {items.length === 0 && total > 0 ? (
            <EmptyState title={`There is no page ${page.page}.`}>
              <p className="zi-text">
                <Link className="zi-link" href={choose({})}>
                  Go to the first page
                </Link>
              </p>
            </EmptyState>
          ) : items.length === 0 ? (
            <EmptyState title="No watch matches.">
              <p className="zi-text">
                <Link className="zi-link" href={brandHref(handle, {})}>
                  Show all watches
                </Link>
              </p>
            </EmptyState>
          ) : (
            <ul className="zi:grid zi:grid-cols-2 zi:gap-4 zi:p-0 zi:list-none zi:sm:grid-cols-3 zi:lg:grid-cols-4">
              {items.map((watch, index) => (
                <WatchCardView
                  key={watch.handle}
                  watch={watch}
                  underRetail={underRetailLine(watch, brand)}
                  eager={index < EAGER_CARDS}
                />
              ))}
            </ul>
          )}

          {pages > 1 && items.length > 0 ? (
            <nav aria-label="Pages" className="zi:flex zi:flex-wrap zi:items-center zi:gap-3">
              {page.page > 1 ? (
                <>
                  <Link className="zi-link" href={toPage(1)}>
                    First
                  </Link>
                  <Link className="zi-link" href={toPage(page.page - 1)} rel="prev">
                    Previous
                  </Link>
                </>
              ) : null}
              <span className="zi-text">
                Page {page.page} of {pages}
              </span>
              {page.page < pages ? (
                <>
                  <Link className="zi-link" href={toPage(page.page + 1)} rel="next">
                    Next
                  </Link>
                  <Link className="zi-link" href={toPage(pages)}>
                    Last
                  </Link>
                </>
              ) : null}
            </nav>
          ) : null}
        </>
      )}

      <div className="zi-text zi-text-muted">
        <LegalNotice />
      </div>

      <section aria-label="Sell or trade" className="zi-stack">
        <SellButton brand={{ handle, name: brand.name }} />
      </section>
      <InstagramFeed />
      {/* PROPOSED wording: the approved legal wording is Person B's (B-2.8) and the owner's to agree. */}
      <p className="zi-text zi-text-muted" data-legal-note>
        Brand and model names belong to their owners. Ask us to confirm any detail before you decide.
      </p>
    </div>
  )
}
