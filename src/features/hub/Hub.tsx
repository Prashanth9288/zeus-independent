// A-2.3 (PRD PUB-1): the hub lists every active brand with country, tier and its number of references, with a search
// box and tier and country filters. A server component: the form is a plain GET form, so it needs no script. The form
// has no action on purpose: it then submits to the address it is on, whatever prefix the store puts in front.
import Link from 'next/link'
import React from 'react'

import { Button } from '@/components/ui/button'
import { brandPath, hubPath } from '@/lib/seo/paths'
import type { HubBrand } from '@/server/queries'

import { filterBrands, hubOptions, type HubFilter } from './filter'
import { EmptyState } from './states'

const FIELD = 'zi:border zi:border-border zi:rounded-md zi:bg-background zi:p-2'
const LABEL = 'zi:flex zi:flex-col zi:gap-1 zi:text-sm'

function Choice({ name, label, all, options, value }: { name: string; label: string; all: string; options: string[]; value: string }) {
  if (options.length === 0) return null
  return (
    <label className={LABEL}>
      {label}
      <select className={FIELD} name={name} defaultValue={value}>
        <option value="">{all}</option>
        {options.map((option) => (
          <option key={option} value={option}>
            {option}
          </option>
        ))}
      </select>
    </label>
  )
}

export function Hub({ brands, filter }: { brands: HubBrand[]; filter: HubFilter }) {
  const { tiers, countries } = hubOptions(brands)
  const shown = filterBrands(brands, filter).sort((a, b) => a.name.localeCompare(b.name, 'en'))
  return (
    <div className="zi-container zi-stack">
      <h1 className="zi-heading">Independent watch brands</h1>
      {brands.length === 0 ? (
        <EmptyState title="No brands are listed yet." />
      ) : (
        <>
          <form method="get" role="search" className="zi:flex zi:flex-wrap zi:items-end zi:gap-3">
            <label className={LABEL}>
              Search by name
              <input className={FIELD} type="search" name="q" defaultValue={filter.q} maxLength={80} />
            </label>
            <Choice name="tier" label="Tier" all="All tiers" options={tiers} value={filter.tier} />
            <Choice name="country" label="Country" all="All countries" options={countries} value={filter.country} />
            <Button type="submit">Show</Button>
          </form>
          <p className="zi-text zi-text-muted">
            {shown.length} of {brands.length} brands
          </p>
          {shown.length === 0 ? (
            <EmptyState title="No brand matches.">
              <p className="zi-text">
                <Link className="zi-link" href={hubPath()}>
                  Show all brands
                </Link>
              </p>
            </EmptyState>
          ) : (
            <ul className="zi:grid zi:gap-4 zi:p-0 zi:list-none zi:sm:grid-cols-2 zi:lg:grid-cols-3">
              {shown.map((brand) => (
                <li key={brand.handle} data-brand-card className="zi:border zi:border-border zi:rounded-md zi:p-4">
                  <h2 className="zi:m-0 zi:text-lg">
                    <Link className="zi-link" href={brandPath(brand.handle)}>
                      {brand.name}
                    </Link>
                  </h2>
                  <p className="zi-text zi-text-muted">{[brand.country, brand.tier].filter(Boolean).join(' · ')}</p>
                  <p className="zi-text">
                    {brand.referenceCount} {brand.referenceCount === 1 ? 'reference' : 'references'}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  )
}
