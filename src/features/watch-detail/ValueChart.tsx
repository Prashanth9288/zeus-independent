import { formatUsd } from '@/domain/currency'
import type { ValuePoint } from '@/server/queries'

// B-2.6 (PRD PUB-4): the value chart. It draws ONLY the stored yearly prices (value-history), one mark each: no line
// between them, no area, no trend, nothing before the first year or after the last. A watch with none draws nothing.

export type ChartBox = { width: number; height: number; padding: number }
export type ChartMark = ValuePoint & { x: number; y: number }

const BOX: ChartBox = { width: 320, height: 140, padding: 24 }

/** Where each stored point sits in the box, in year order. A higher price sits higher. */
export function valueChartPoints(points: readonly ValuePoint[], box: ChartBox = BOX): ChartMark[] {
  const sorted = points.filter((p) => Number.isFinite(p.year) && Number.isFinite(p.usd)).sort((a, b) => a.year - b.year)
  if (sorted.length === 0) return []
  const { width, height, padding } = box
  const years = sorted.map((p) => p.year)
  const prices = sorted.map((p) => p.usd)
  const [minYear, maxYear] = [Math.min(...years), Math.max(...years)]
  const [minUsd, maxUsd] = [Math.min(...prices), Math.max(...prices)]
  const across = (year: number) =>
    maxYear === minYear ? width / 2 : padding + ((year - minYear) / (maxYear - minYear)) * (width - 2 * padding)
  const up = (usd: number) =>
    maxUsd === minUsd ? height / 2 : padding + ((maxUsd - usd) / (maxUsd - minUsd)) * (height - 2 * padding)
  return sorted.map((p) => ({ ...p, x: across(p.year), y: up(p.usd) }))
}

export function ValueChart({ points }: { points: readonly ValuePoint[] }) {
  const marks = valueChartPoints(points)
  if (marks.length === 0) return null
  const label = `Yearly prices: ${marks.map((m) => `${m.year} ${formatUsd(m.usd)}`).join(', ')}`
  return (
    <figure>
      <svg role="img" aria-label={label} viewBox={`0 0 ${BOX.width} ${BOX.height + 20}`} width="100%" style={{ maxWidth: BOX.width }}>
        {marks.map((m, n) => (
          <g key={`${m.year}-${m.usd}-${n}`}>
            <circle cx={m.x} cy={m.y} r={4} fill="currentColor">
              <title>{`${m.year}: ${formatUsd(m.usd)}`}</title>
            </circle>
            <text x={m.x} y={BOX.height + 14} textAnchor="middle" fontSize={11}>
              {m.year}
            </text>
          </g>
        ))}
      </svg>
      <figcaption>Recorded yearly prices only; nothing is drawn between the years.</figcaption>
    </figure>
  )
}
