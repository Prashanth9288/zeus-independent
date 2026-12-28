import React from 'react'

import { isWebLink } from '@/domain/rules/web-link'
import { Money } from '@/features/currency-switcher'
import { MODEL_SCOPE_LABEL } from '@/features/legal'
import { localeOf } from '@/lib/seo/languages'
import type { MarketNoteView } from '@/server/queries'

import { brandStrings } from './strings'

const known = (usd: number | null): boolean => usd !== null && Number.isFinite(usd) && usd >= 0

function dayOf(date: string, lang: string): string | null {
  const day = new Date(`${date}T00:00:00Z`)
  if (Number.isNaN(day.getTime())) return null
  return new Intl.DateTimeFormat(localeOf(lang), { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(day)
}

/**
 * The market chip and the estimate line of a card (PRD PUB-5). The watch page of Person B says the same in the same words.
 * A market estimate is shown only with a source link and a date (guide 8.2), so without both the card shows neither line.
 */
export function MarketLines({ note, lang }: { note: MarketNoteView; lang: string }) {
  const words = brandStrings(lang)
  const day = dayOf(note.date, lang)
  const source = note.sources.find((link) => isWebLink(link))
  if (!day || !source) return null
  const low = known(note.lowUsd)
  const high = known(note.highUsd)
  return (
    <>
      {note.position ? (
        <p data-market-chip className="zi-text zi:self-start zi:border zi:border-border zi:rounded-md zi:px-2">
          {words.position[note.position]}
        </p>
      ) : null}
      {low || high ? (
        <p data-estimate className="zi-text">
          {low && high ? words.estimate : low ? words.estimateFrom : words.estimateUpTo}{' '}
          {low ? <Money usd={note.lowUsd} /> : null}
          {low && high ? ` ${words.to} ` : null}
          {high ? <Money usd={note.highUsd} /> : null}
          {note.scope === 'model' ? ` ${MODEL_SCOPE_LABEL}` : null} {words.basedOn(words.basis[note.basis], day)}{' '}
          <a className="zi-link" href={source} target="_blank" rel="noopener noreferrer nofollow">
            {words.source}
          </a>
        </p>
      ) : null}
    </>
  )
}
