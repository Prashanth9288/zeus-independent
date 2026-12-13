// @vitest-environment jsdom
/**
 * Proves that `pnpm test:unit` finds and runs screen tests (.tsx) and can draw a component (package B-1.1).
 */
import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

afterEach(cleanup)

function Greeting({ name }: { name: string }) {
  return <p role="status">Hello, {name}</p>
}

describe('screen tests', () => {
  it('run in jsdom and render a component', () => {
    const { getByRole } = render(<Greeting name="test" />)
    expect(getByRole('status').textContent).toBe('Hello, test')
  })
})
