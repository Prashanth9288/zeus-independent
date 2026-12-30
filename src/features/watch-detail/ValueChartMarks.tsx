'use client'

import { useLanguage } from '@/components/ui/language'
import { useMoneyText } from '@/features/currency-switcher'

import { watchStrings } from './strings'
import type { ChartBox, ChartMark } from './ValueChart'

// The drawn part of the value chart. A client component because its labels and titles follow the visitor's chosen
// currency (contract C15, useMoneyText); with no currency provider they are in US dollars, as the server sends them.
export function ValueChartMarks({ marks, box }: { marks: readonly ChartMark[]; box: ChartBox }) {
  const money = useMoneyText()
  const label = watchStrings(useLanguage()).chartLabel(marks.map((m) => `${m.year} ${money(m.usd)}`).join(', '))
  return (
    <svg role="img" aria-label={label} viewBox={`0 0 ${box.width} ${box.height + 20}`} width="100%" style={{ maxWidth: box.width }}>
      {marks.map((m, n) => (
        <g key={`${m.year}-${m.usd}-${n}`}>
          <circle cx={m.x} cy={m.y} r={4} fill="currentColor">
            <title>{`${m.year}: ${money(m.usd)}`}</title>
          </circle>
          <text x={m.x} y={box.height + 14} textAnchor="middle" fontSize={11}>
            {m.year}
          </text>
        </g>
      ))}
    </svg>
  )
}
