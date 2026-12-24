// A-2.1: shadcn's class helper. It joins class names, and of two clashing zi: utilities keeps the later one. The
// design system's own zi- classes are not utilities, so they are always kept.
import { clsx, type ClassValue } from 'clsx'
import { extendTailwindMerge } from 'tailwind-merge'

const merge = extendTailwindMerge({ prefix: 'zi' })

export function cn(...inputs: ClassValue[]): string {
  return merge(clsx(inputs))
}
