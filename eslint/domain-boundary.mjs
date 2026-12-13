// Layer rule 1: business rules in src/domain/ stay plain TypeScript.
// They may not import Payload, Next.js or React, so they can be unit tested without a
// database or a browser, and hooks and pages call them instead of holding rules of their own.

const message =
  'src/domain must not import Payload, Next.js or React. Keep the rule here as a plain ' +
  'function and call it from src/collections, src/hooks or src/app.'

// The package itself or any of its subpaths (payload/shared, next/server, react/jsx-runtime ...),
// every @payloadcms/* package, and the @payload-config alias. A local file such as './next' does not match.
const FORBIDDEN = '^(payload|next|react|react-dom)(/.*)?$|^@payloadcms/|^@payload-config$'

// The same list for import('...') and import(`...`). Selector regexes may not contain a '/', so it is
// written as \x2F there.
const forbiddenInSelector = `/${FORBIDDEN.replaceAll('/', '\\x2F')}/`

export const domainBoundary = {
  name: 'zi/domain-boundary',
  files: ['src/domain/**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}'],
  rules: {
    'no-restricted-imports': ['error', { patterns: [{ regex: FORBIDDEN, message }] }],
    // A dynamic import() is not seen by no-restricted-imports.
    'no-restricted-syntax': [
      'error',
      { selector: `ImportExpression[source.value=${forbiddenInSelector}]`, message },
      {
        selector:
          "ImportExpression[source.type='TemplateLiteral'][source.expressions.length=0]" +
          `[source.quasis.0.value.cooked=${forbiddenInSelector}]`,
        message,
      },
    ],
  },
}
