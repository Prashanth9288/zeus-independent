// B-2.5 (decision D4): two-factor login is built now and stays OFF while developing. The owner switches it on with
// ZI_TWO_FACTOR=on before anything is visible outside the team (B-2.9, AP-20), after enrolling every human account.

/** On only when ZI_TWO_FACTOR is exactly "on"; anything else (missing, "true", "ON") is off. */
export function isTwoFactorOn(env: Record<string, string | undefined> = process.env): boolean {
  return env.ZI_TWO_FACTOR === 'on'
}

/** The authenticator code or recovery code sent with a login, as trimmed text; anything else is ignored. */
export function readLoginCode(data: unknown): { code?: string; recoveryCode?: string } {
  if (!data || typeof data !== 'object') return {}
  const { twoFactorCode, recoveryCode } = data as Record<string, unknown>
  if (typeof twoFactorCode === 'string' && twoFactorCode.trim() !== '') return { code: twoFactorCode.trim() }
  if (typeof recoveryCode === 'string' && recoveryCode.trim() !== '') return { recoveryCode: recoveryCode.trim() }
  return {}
}
