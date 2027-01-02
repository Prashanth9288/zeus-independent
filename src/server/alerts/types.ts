// B-6.6 (PUB-15): the shapes the save-and-alert code shares. The store hides the tables (src/server/alerts/store.ts
// is the real one, the tests use one in memory); the mailer is the email service of B-2.4 (Resend) or a stand-in.

/** A market note's range in US dollars; either end may be missing. */
export type NoteRange = { lowUsd: number | null; highUsd: number | null }

/** A watch as the alerts need it: its name for the email, its page and whether it is live. */
export type AlertWatch = { id: number; handle: string; name: string; path: string; live: boolean }

/** One alert contact: an email address for one watch. */
export type AlertContact = {
  id: number
  email: string
  watchId: number
  /** The stored value the link token is made from (with the server's secret); never shown, never logged. */
  tokenNonce: string
  /** The SHA-256 of the link token the row is found by. */
  tokenHash: string
  createdAt: string
  /** When its owner clicked the confirmation link; null while it is only a request. */
  confirmedAt: string | null
  /** The range it was last told about (or the one it confirmed against). */
  lastLowUsd: number | null
  lastHighUsd: number | null
}

export type NewAlertContact = {
  email: string
  /** The address as counted for the per-address limit (alertEmailKey). */
  emailKey: string
  watchId: number
  tokenNonce: string
  tokenHash: string
  consentAt: string
  consentWording: string
}

export interface AlertStore {
  /** The live watch with this handle, or null (a draft or hidden watch is never confirmed to anyone). */
  liveWatch(handle: string): Promise<AlertWatch | null>
  /** Adds the request and answers its id, or null when this email already has one for this watch. */
  addContact(contact: NewAlertContact): Promise<number | null>
  /** How many requests this address (as counted, emailKey) made since `since`, for any watch. */
  recentRequests(emailKey: string, since: string): Promise<number>
  contactByTokenHash(hash: string): Promise<AlertContact | null>
  confirm(id: number, at: string, range: NoteRange | null): Promise<void>
  remove(id: number): Promise<void>
  /** Stores the hash of the link token made with the current secret (after PAYLOAD_SECRET changed). */
  rekey(id: number, tokenHash: string): Promise<void>
  /** The newest note's range for each watch that has a note. */
  newestRanges(watchIds: number[]): Promise<Map<number, NoteRange>>
  /** These watches, live or not. */
  watches(watchIds: number[]): Promise<Map<number, AlertWatch>>
  /** Confirmed contacts, oldest first, at most `limit`. */
  confirmedContacts(limit: number): Promise<AlertContact[]>
  markAlerted(id: number, range: NoteRange, at: string): Promise<void>
  /** Contacts made before `createdBefore`, and requests never confirmed made before `unconfirmedBefore`; oldest first. */
  oldContacts(query: { createdBefore: string; unconfirmedBefore: string; limit: number }): Promise<AlertContact[]>
}

/** `headers`: extra mail headers (today only the one-click unsubscribe pair of the alert email, guide finding 71). */
export type MailMessage = { to: string; subject: string; text: string; html: string; headers?: Record<string, string> }
/** Sends one email; answers false when it was not sent. */
export type Mailer = (message: MailMessage) => Promise<boolean>

/** A store, or a way to open one (opened only after the cheap checks). */
export type StoreSource = AlertStore | (() => Promise<AlertStore>)
export const openStore = async (source: StoreSource): Promise<AlertStore> =>
  typeof source === 'function' ? source() : source
