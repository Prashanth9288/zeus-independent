import type { MailMessage } from './types'

// B-6.6: the two emails. Plain words, no figure (the note is on the watch page; prices stay blank until the owner
// approves them), and the unsubscribe link in each. The watch name is escaped in the HTML copy.

const escape = (text: string): string =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')
const link = (url: string, label: string) => `<a href="${escape(url)}">${escape(label)}</a>`
const SIGNATURE = 'Zeus Independent'

export function confirmationEmail({
  to,
  watchName,
  links,
}: {
  to: string
  watchName: string
  links: { confirm: string; unsubscribe: string }
}): MailMessage {
  return {
    to,
    subject: `Please confirm your market-note alert for ${watchName}`,
    text: [
      `Please confirm that you want an email when the market note for ${watchName} changes.`,
      '',
      `Confirm: ${links.confirm}`,
      '',
      'If you did not ask for this, ignore this email: nothing more will be sent.',
      `To remove your address now: ${links.unsubscribe}`,
      '',
      SIGNATURE,
    ].join('\n'),
    html: [
      `<p>Please confirm that you want an email when the market note for ${escape(watchName)} changes.</p>`,
      `<p>${link(links.confirm, 'Confirm my alert')}</p>`,
      `<p>If you did not ask for this, ignore this email: nothing more will be sent. ${link(links.unsubscribe, 'Remove my address now')}.</p>`,
      `<p>${SIGNATURE}</p>`,
    ].join('\n'),
  }
}

export function alertEmail({
  to,
  watchName,
  watchUrl,
  unsubscribeUrl,
}: {
  to: string
  watchName: string
  watchUrl: string
  unsubscribeUrl: string
}): MailMessage {
  return {
    to,
    subject: `The market note for ${watchName} has changed`,
    text: [
      `The market note for ${watchName} has changed.`,
      '',
      `See it: ${watchUrl}`,
      '',
      'You get this email because you asked to be told when this note changes.',
      `Unsubscribe: ${unsubscribeUrl}`,
      '',
      SIGNATURE,
    ].join('\n'),
    html: [
      `<p>The market note for ${escape(watchName)} has changed.</p>`,
      `<p>${link(watchUrl, 'See the watch')}</p>`,
      `<p>You get this email because you asked to be told when this note changes. ${link(unsubscribeUrl, 'Unsubscribe')}.</p>`,
      `<p>${SIGNATURE}</p>`,
    ].join('\n'),
  }
}
