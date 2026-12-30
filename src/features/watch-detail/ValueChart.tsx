import type { ValuePoint } from '@/server/queries'

import { ValueChartMarks } from './ValueChartMarks'
import { WatchWords } from './WatchWords'

// B-2.6 (PRD PUB-4): the value chart. It draws ONLY the stored yearly prices (value-history), one mark each: no line
// between them, no area, no trend, nothing before the first year or after the last. A watch with none draws nothing.

export type ChartBox = { width: number; height: number; padding: number }
export type ChartMark = ValuePoint & { x: number; y: number }

const BOX: ChartBox = { width: 320, height: 140, padding: 24 }

/** Where each stored point sits in the box, in year order. A higher price sits higher. */
export function valueChartPoints(points: readonly ValuePoint[], box: ChartBox = BOX): ChartMark[] {
  const sorted = points.filter((p) => Number.isFinite(p.year) && Number.isFinite(p.usd) && p.usd >= 0).sort((a, b) => a.year - b.year)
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
  // Named fields only: these marks are sent to the browser, so a field added to ValuePoint later is not sent with them.
  return sorted.map((p) => ({ year: p.year, usd: p.usd, x: across(p.year), y: up(p.usd) }))
}

export function ValueChart({ points }: { points: readonly ValuePoint[] }) {
  const marks = valueChartPoints(points)
  if (marks.length === 0) return null
  return (
    <figure>
      <ValueChartMarks marks={marks} box={BOX} />
      <figcaption>
        <WatchWords name="chartCaption" />
      </figcaption>
    </figure>
  )
}
