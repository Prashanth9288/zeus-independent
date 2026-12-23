// @vitest-environment jsdom
// A-2.1: the shared interface pieces in src/components/ui/ (shadcn style): the class helper and the first component.
import { cleanup, render, screen } from '@testing-library/react'
import React from 'react'
import { afterEach, describe, expect, it } from 'vitest'

import { Button, buttonVariants } from '@/components/ui/button'
import { cn } from '@/components/ui/cn'

afterEach(cleanup)

describe('cn, the class helper', () => {
  it('lets the later of two clashing zi: utilities win', () => {
    expect(cn('zi:px-2', 'zi:px-4')).toBe('zi:px-4')
    expect(cn('zi:text-ink', 'zi:text-brand')).toBe('zi:text-brand')
  })

  it('keeps a size and a colour, which do not clash', () => {
    expect(cn('zi:text-xl', 'zi:text-ink')).toBe('zi:text-xl zi:text-ink')
  })

  it("never drops the design system's own classes, and skips what is switched off", () => {
    expect(cn('zi-text', 'zi-text-muted', false, undefined, { 'zi-link': false })).toBe('zi-text zi-text-muted')
  })
})

describe('Button', () => {
  it("is a button that submits nothing, in the design system's primary look", () => {
    render(<Button>Ask</Button>)
    const button = screen.getByRole('button', { name: 'Ask' })
    expect(button.getAttribute('type')).toBe('button')
    expect(button.className).toBe('zi-button zi-button-primary')
  })

  it('has a quieter look, takes extra utilities and passes its props on', () => {
    render(
      <Button variant="outline" type="submit" disabled className="zi:mt-4">
        Send
      </Button>,
    )
    const button = screen.getByRole('button', { name: 'Send' })
    expect(button.className).toBe('zi-button zi:mt-4')
    expect(button.getAttribute('type')).toBe('submit')
    expect(button.hasAttribute('disabled')).toBe(true)
  })

  it('gives the same classes to a link that should look like a button', () => {
    expect(buttonVariants({ variant: 'outline' })).toBe('zi-button')
  })
})
