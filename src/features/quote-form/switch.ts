// B-6.12: the quote form and its route are OFF until the owner's yes to the consent wording and the form (AP-40, after
// counsel, AP-25). The owner sets ZI_QUOTE_FORM=on in the host's settings; anything else keeps both switched off.
// Read on the server only: in a browser the setting is not there, so the form stays hidden.
export function quoteFormSwitchedOn(env: Record<string, string | undefined> = process.env): boolean {
  return (env.ZI_QUOTE_FORM ?? '').trim() === 'on'
}
