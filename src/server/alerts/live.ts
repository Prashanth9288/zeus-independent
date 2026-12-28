import config from '@payload-config'
import { getPayload } from 'payload'

import { readPublicBase } from '@/lib/seo/site'

import { payloadAlertStore, payloadMailer } from './store'
import type { AlertStore, Mailer } from './types'

// B-6.6: what the three routes use in the running app. The database is opened only after the cheap checks (the store
// is a function), and the mailer is the email service of B-2.4.
export const liveStore = async (): Promise<AlertStore> => payloadAlertStore(await getPayload({ config }))
export const liveMailer: Mailer = async (message) => payloadMailer(await getPayload({ config }))(message)
export const liveSecret = (env: Record<string, string | undefined> = process.env): string => env.PAYLOAD_SECRET ?? ''
export const liveBase = (env: Record<string, string | undefined> = process.env): string => readPublicBase(env)
