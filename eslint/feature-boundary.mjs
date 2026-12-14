// Layer rule 2: a feature folder src/features/<name>/ is used only through its index.ts.
// Code outside the folder may import 'src/features/<name>' (or its index) but never a file
// inside it; files inside the folder import each other freely.
//
// A small local rule rather than no-restricted-imports: it resolves relative paths ('../x'),
// the '@/' alias and 'src/...' (tsconfig baseUrl) against the importing file, so a feature
// reaching into a sibling ('../brand-gallery/Card') is caught as well.

import path from 'node:path'

const toPosix = (p) => p.split(path.sep).join('/')

// The import target as a project-relative posix path, or null for a package import.
function projectPath(specifier, fromFile, cwd) {
  let target
  if (specifier.startsWith('@/')) target = path.resolve(cwd, 'src', specifier.slice(2))
  else if (specifier === 'src' || specifier.startsWith('src/')) target = path.resolve(cwd, specifier)
  else if (specifier === '.' || specifier === '..' || specifier.startsWith('./') || specifier.startsWith('../'))
    target = path.resolve(path.dirname(fromFile), specifier)
  else return null
  return toPosix(path.relative(cwd, target))
}

// 'src/features/hub/parts/Card' -> { name: 'hub', rest: 'parts/Card' }; anything else -> null.
function featureOf(projectRelative) {
  if (!projectRelative) return null
  const [top, folder, name, ...rest] = projectRelative.split('/')
  if (top !== 'src' || folder !== 'features' || !name) return null
  return { name, rest: rest.join('/') }
}

const isIndex = (rest) => rest === '' || /^index(\.(ts|tsx|mts|js|jsx|mjs))?$/.test(rest)

const featureIndexOnly = {
  meta: {
    type: 'problem',
    docs: { description: 'Outside a src/features/<name>/ folder, import only its index.ts.' },
    schema: [],
    messages: {
      deep:
        "Outside its folder, import '{{feature}}' (its index.ts), not '{{specifier}}'. " +
        'Export what other folders need from that index.',
    },
  },
  create(context) {
    const cwd = context.cwd
    const file = path.resolve(cwd, context.filename)
    const own = featureOf(toPosix(path.relative(cwd, file)))

    function check(node) {
      const source = node.source
      if (!source || source.type !== 'Literal' || typeof source.value !== 'string') return
      const target = featureOf(projectPath(source.value, file, cwd))
      if (!target || isIndex(target.rest)) return
      if (own && own.name === target.name) return
      context.report({
        node: source,
        messageId: 'deep',
        data: { feature: `src/features/${target.name}`, specifier: source.value },
      })
    }

    return {
      ImportDeclaration: check,
      ExportNamedDeclaration: check,
      ExportAllDeclaration: check,
      ImportExpression: check,
    }
  },
}

export const featureBoundary = {
  name: 'zi/feature-boundary',
  // Application code only: tests may reach a feature's internal parts to test them.
  files: ['src/**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}'],
  plugins: {
    'zi-boundaries': {
      meta: { name: 'zi-boundaries' },
      rules: { 'feature-index-only': featureIndexOnly },
    },
  },
  rules: {
    'zi-boundaries/feature-index-only': 'error',
  },
}
