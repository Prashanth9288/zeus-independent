'use client'

import { Link, NavGroup } from '@payloadcms/ui'
import { usePathname } from 'next/navigation'

export type MenuLink = { href: string; label: string }

/** One group of the sidebar, drawn with Payload's own parts and class names so that it looks like the others. */
export function AdminMenuLinks({ label, isOpen, links }: { label: string; isOpen?: boolean; links: MenuLink[] }) {
  const pathname = usePathname()
  return (
    <NavGroup label={label} isOpen={isOpen}>
      {links.map(({ href, label: text }) => {
        const current = pathname === href
        return (
          <Link key={href} className="nav__link" href={href} prefetch={false} aria-current={current ? 'page' : undefined}>
            {current ? <div className="nav__link-indicator" /> : null}
            <span className="nav__link-label">{text}</span>
          </Link>
        )
      })}
    </NavGroup>
  )
}
