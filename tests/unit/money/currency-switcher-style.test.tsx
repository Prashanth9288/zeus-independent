// @vitest-environment jsdom
// A-2.9: the currency menu is drawn like the other form fields of the public pages (the hub's filters, the brand
// page's search), not as the browser's bare control.
import { readFileSync } from 'node:fs'

import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { CurrencySwitcher } from '@/features/currency-switcher'
import { CurrencyProvider } from '@/features/currency-switcher/CurrencyProvider'

vi.mock('@/lib/analytics', () => ({ track: vi.fn() }))

const RATES = [{ currency: 'EUR', date: '2026-12-22', perUsd: 0.9, stale: false }]

afterEach(cleanup)

const draw = (rates = RATES) =>
  render(
    <CurrencyProvider rates={rates}>
      <CurrencySwitcher />
    </CurrencyProvider>,
  )

describe('the look of the currency menu', () => {
  it('gives the menu the one class of every form field, which the hub and the brand page use too', () => {
    draw()
    expect(screen.getByRole('combobox', { name: 'Currency' }).classList).toContain('zi-field')
    for (const page of ['hub/Hub.tsx', 'brand-gallery/BrandGallery.tsx']) {
      expect(readFileSync(`src/features/${page}`, 'utf8'), page).toMatch(/['"]zi-field['"]/)
    }
  })

  it('lays the label and the menu in one line and puts the note on its own, in muted text', () => {
    const { container } = draw()
    const box = container.querySelector('[data-currency]')!
    expect(box.classList).toContain('zi:flex')
    expect(box.classList).toContain('zi:items-center')
    const note = box.querySelector('p')
    // Dollars are chosen first, so the note under the menu is the dollar line.
    expect(note?.classList).toContain('zi:basis-full')
    expect(note?.classList).toContain('zi:text-muted-foreground')
    expect(note?.classList).toContain('zi:m-0')
  })

  it('keeps the dollar-only line small and muted when there is no rate', () => {
    const { container } = draw([])
    const line = container.querySelector('p[data-currency]')!
    for (const name of ['zi:m-0', 'zi:text-sm', 'zi:text-muted-foreground']) expect(line.classList).toContain(name)
  })
})
