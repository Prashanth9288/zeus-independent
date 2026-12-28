import { ecbSource } from './ecb'

/** One rate as a source gives it: how many units of the currency one US dollar buys on the day it was published. */
export type FetchedRate = { currency: string; date: string; perUsd: number }

/**
 * Where the day's rates come from. `name` is stored with every row. fetchRates() gives up on its own (its own time
 * limit) and throws when the source cannot be read; it never makes a rate up.
 */
export type FxSource = { name: string; fetchRates(): Promise<FetchedRate[]> }

/**
 * The source the job reads. Which one may be used is the owner's decision (AP-21): on 26 December 2026 they approved the
 * European Central Bank for every currency it publishes, rupees included; any other currency stays in US dollars.
 * Null would mean that no source is approved, and then the job refuses to run.
 */
export function approvedSource(): FxSource | null {
  return ecbSource
}
