/** PRD security: strong passwords. Payload's own minimum is 3 characters. */
export const MIN_PASSWORD_LENGTH = 12

/**
 * Returns what is wrong with a password someone is trying to set, or nothing if it is fine.
 * A missing or empty password is left to Payload, which requires one when an account is created.
 * A password that is only blank space is refused: it would pass the length rule but Payload cannot sign it in.
 * The message never repeats the password.
 */
export function passwordProblem(value: unknown): string | undefined {
  if (value === undefined || value === null || value === '') return undefined
  // Counts characters, not UTF-16 units, so six emoji do not pass as twelve characters.
  if (typeof value !== 'string' || [...value].length < MIN_PASSWORD_LENGTH) {
    return `Passwords must be at least ${MIN_PASSWORD_LENGTH} characters long.`
  }
  // Payload's own sign-in refuses a password that is blank once trimmed, so an account made with one could never
  // sign in. Refuse it here, where the person is told.
  if (value.trim() === '') return 'Passwords cannot be blank or only spaces.'
  return undefined
}
