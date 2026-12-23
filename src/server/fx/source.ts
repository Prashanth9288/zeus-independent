/** One rate as a source gives it: how many units of the currency one US dollar buys on the day it was published. */
export type FetchedRate = { currency: string; date: string; perUsd: number }

/**
 * Where the day's rates come from. `name` is stored with every row. fetchRates() gives up on its own (its own time
 * limit) and throws when the source cannot be read; it never makes a rate up.
 */
export type FxSource = { name: string; fetchRates(): Promise<FetchedRate[]> }

/**
 * The source the job reads, or null while there is none. Which source may be used is the owner's decision (AP-21): the
 * Indian reference rate needs written permission for business use, and the European bank says its rates are not for
 * transaction purposes. Nothing is fetched from anywhere until that answer is in.
 */
export function approvedSource(): FxSource | null {
  return null
}
