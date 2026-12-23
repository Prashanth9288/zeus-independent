// A-2.1: the first shared component, in shadcn's style (variants with cva, joined with cn). It wears the design
// system's own .zi-button classes, so a button has one look whether a block uses this or writes the class itself.
import { cva, type VariantProps } from 'class-variance-authority'
import React, { type ComponentProps } from 'react'

import { cn } from './cn'

export const buttonVariants = cva('zi-button', {
  variants: {
    variant: {
      default: 'zi-button-primary',
      outline: '',
    },
  },
  defaultVariants: { variant: 'default' },
})

export type ButtonProps = ComponentProps<'button'> & VariantProps<typeof buttonVariants>

export function Button({ className, variant, type = 'button', ...props }: ButtonProps) {
  return <button type={type} className={cn(buttonVariants({ variant }), className)} {...props} />
}
