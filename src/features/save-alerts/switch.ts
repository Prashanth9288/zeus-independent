// B-6.6: save-and-alert (the form, its route, the confirmation link and the daily alert check) is OFF until the owner's
// yes to the consent wording and the feature (AP-40, after counsel, AP-25). The owner sets ZI_SAVE_ALERTS=on in the
// host's settings; anything else keeps it switched off. Unsubscribing works either way. Read on the server only: in a
// browser the setting is not there, so the control stays hidden.
export function saveAlertsSwitchedOn(env: Record<string, string | undefined> = process.env): boolean {
  return (env.ZI_SAVE_ALERTS ?? '').trim() === 'on'
}
