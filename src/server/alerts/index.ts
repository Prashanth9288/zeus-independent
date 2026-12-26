// B-6.6 (PUB-15): save a watch and get an email when its market note changes.
export { alertEmail, confirmationEmail } from './emails'
export { defaultLinkLimiter, handleConfirm, handleUnsubscribe } from './manage'
export { UNCONFIRMED_DAYS, alertRetentionCommand, readAlertRetentionSettings, runAlertRetention } from './retention'
export { parseSaveAlert, recordSaveAlert } from './save-alert'
export { payloadAlertStore, payloadMailer } from './store'
export { alertSweepCommand, rangeChanged, readAlertSweepSettings, runAlertSweep } from './sweep'
export { alertLinks, alertToken, hashAlertToken, isAlertToken, newAlertNonce } from './tokens'
export type { AlertContact, AlertStore, AlertWatch, MailMessage, Mailer, NoteRange } from './types'
