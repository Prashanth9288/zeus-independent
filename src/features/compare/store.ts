'use client'

import { useSyncExternalStore } from 'react'

import { addPick, cleanPicks, removePick, type AddOutcome, type ComparePick } from '@/domain/rules/compare'

// B-6.9 (PRD PUB-14): the visitor's chosen watches, kept in this browser only (localStorage), never sent anywhere.
// At most three (rules in src/domain/rules/compare.ts); a fourth is refused. Every part that shows the choice reads it
// through useCompareSelection(), so a toggle, the tray and other tabs stay in step.

export const STORAGE_KEY = 'zi-compare'

const EMPTY: ComparePick[] = []
const listeners = new Set<() => void>()
// The last list read, and the stored text it came from: useSyncExternalStore needs the same object for the same
// value, or React draws again forever. `memory` is the list while the browser refuses storage.
let snapshot: { raw: string | null; list: ComparePick[] } | null = null
let memory: ComparePick[] = EMPTY
let blocked = false

function storedText(): string | null {
  try {
    return window.localStorage.getItem(STORAGE_KEY)
  } catch {
    blocked = true
    return null
  }
}

function parse(raw: string | null): ComparePick[] {
  if (raw === null) return EMPTY
  try {
    return cleanPicks(JSON.parse(raw))
  } catch {
    return EMPTY
  }
}

export function readSelection(): ComparePick[] {
  if (typeof window === 'undefined') return EMPTY
  const raw = storedText()
  // Once the browser has refused storage, the list of this page is the truth (a stored copy may be out of date).
  if (blocked) return memory
  if (snapshot && snapshot.raw === raw) return snapshot.list
  snapshot = { raw, list: parse(raw) }
  return snapshot.list
}

function write(list: ComparePick[]) {
  memory = list.length === 0 ? EMPTY : list
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(list))
  } catch {
    blocked = true
    // Storage refused (private mode, full or blocked): the choice lasts for this page only.
  }
  snapshot = null
  for (const listener of listeners) listener()
}

/** Add a watch; 'full' when three are already chosen (the list does not change). */
export function addToCompare(pick: ComparePick): AddOutcome {
  const { list, outcome } = addPick(readSelection(), pick)
  if (outcome === 'added') write(list)
  return outcome
}

export function removeFromCompare(pick: ComparePick) {
  write(removePick(readSelection(), pick))
}

/** Make the choice exactly these watches (at most three), for example the ones a compare page shows. */
export function replaceSelection(picks: readonly ComparePick[]) {
  const list = cleanPicks(picks)
  const current = readSelection()
  if (list.length === current.length && list.every((p, n) => p.brandHandle === current[n].brandHandle && p.handle === current[n].handle)) return
  write(list)
}

export function clearSelection() {
  write([])
}

function onStorage(event: StorageEvent) {
  if (event.key !== null && event.key !== STORAGE_KEY) return
  snapshot = null
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  if (listeners.size === 1) window.addEventListener('storage', onStorage)
  return () => {
    listeners.delete(listener)
    if (listeners.size === 0) window.removeEventListener('storage', onStorage)
  }
}

const serverSnapshot = () => EMPTY

/** The chosen watches; empty on the server and in the first browser render, then the stored choice. */
export function useCompareSelection(): ComparePick[] {
  return useSyncExternalStore(subscribe, readSelection, serverSnapshot)
}

/** Tests only: forget what was read, so the next read comes from storage again. */
export function resetForTests() {
  snapshot = null
  memory = EMPTY
  blocked = false
}
