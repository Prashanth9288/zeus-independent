import { DefaultTemplate } from '@payloadcms/next/templates'
import { SetStepNav } from '@payloadcms/ui'
import type { AdminViewServerProps } from 'payload'
import type { ReactNode } from 'react'

/**
 * B-1.3 follow-up: Payload's own page (sidebar, header) around a custom screen, which Payload draws bare. The header
 * keeps the name of the page before unless the screen sets its own. Kept apart from AdminFrame, because this file
 * loads Payload's style files and a unit test cannot.
 */
export function PayloadShell({ screen, title, children }: { screen: AdminViewServerProps; title: string; children: ReactNode }) {
  const { locale, permissions, req, visibleEntities } = screen.initPageResult
  return (
    <DefaultTemplate
      i18n={req.i18n}
      locale={locale}
      params={screen.params}
      payload={req.payload}
      permissions={permissions}
      req={req}
      searchParams={screen.searchParams}
      user={req.user ?? undefined}
      viewActions={screen.viewActions}
      // A fresh object, as Payload's own pages pass it: React may not write to the one of initPageResult.
      visibleEntities={{ collections: visibleEntities.collections, globals: visibleEntities.globals }}
    >
      <SetStepNav nav={[{ label: title }]} />
      {children}
    </DefaultTemplate>
  )
}
