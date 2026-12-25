// A-2.3 (PRD PUB-1): the hub lists every active brand with country, tier and its number of references, with a search
// box and tier and country filters. A server component: the form is a plain GET form, so it needs no script. The form
// has no action on purpose: it then submits to the address it is on, whatever prefix the store puts in front.
import Link from 'next/link'
import React from 'react'

import { Button } from '@/components/ui/button'
import { LanguageSwitch } from '@/components/ui/language-switch'
import { DEFAULT_LANGUAGE, localeOf } from '@/lib/seo/languages'
import { brandPath, hubPath } from '@/lib/seo/paths'
import type { HubBrand } from '@/server/queries'

import { filterBrands, hubOptions, type HubFilter } from './filter'
import { EmptyState } from './states'
import { hubStrings } from './strings'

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

export function Hub({ brands, filter, lang = DEFAULT_LANGUAGE }: { brands: HubBrand[]; filter: HubFilter; lang?: string }) {
  const words = hubStrings(lang)
  const { tiers, countries } = hubOptions(brands)
  const shown = filterBrands(brands, filter).sort((a, b) => a.name.localeCompare(b.name, localeOf(lang)))
  return (
    <div className="zi-container zi-stack">
      <LanguageSwitch current={lang} hrefFor={hubPath} label={words.languages} />
      <h1 className="zi-heading">{words.heading}</h1>
      {brands.length === 0 ? (
        <EmptyState title={words.none} />
      ) : (
        <>
          <form method="get" role="search" className="zi:flex zi:flex-wrap zi:items-end zi:gap-3">
            <label className={LABEL}>
              {words.search}
              <input className={FIELD} type="search" name="q" defaultValue={filter.q} maxLength={80} />
            </label>
            <Choice name="tier" label={words.tier} all={words.allTiers} options={tiers} value={filter.tier} />
            <Choice name="country" label={words.country} all={words.allCountries} options={countries} value={filter.country} />
            <Button type="submit">{words.show}</Button>
          </form>
          <p className="zi-text zi-text-muted">
            {words.shown(shown.length, brands.length)}
          </p>
          {shown.length === 0 ? (
            <EmptyState title={words.noMatch}>
              <p className="zi-text">
                <Link className="zi-link" href={hubPath(lang)}>
                  {words.showAll}
                </Link>
              </p>
            </EmptyState>
          ) : (
            <ul className="zi:grid zi:gap-4 zi:p-0 zi:list-none zi:sm:grid-cols-2 zi:lg:grid-cols-3">
              {shown.map((brand) => (
                <li key={brand.handle} data-brand-card className="zi:border zi:border-border zi:rounded-md zi:p-4">
                  <h2 className="zi:m-0 zi:text-lg">
                    <Link className="zi-link" href={brandPath(brand.handle, lang)}>
                      {brand.name}
                    </Link>
                  </h2>
                  <p className="zi-text zi-text-muted">{[brand.country, brand.tier].filter(Boolean).join(' · ')}</p>
                  <p className="zi-text">
                    {words.references(brand.referenceCount)}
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
