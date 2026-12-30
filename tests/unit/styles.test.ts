// A-2.1: the style rules test. It fails on a colour outside the tokens, any !important, any class not starting with zi-,
// any bare element selector, and an @import of all of Tailwind; and it holds the shadcn prefix mapping in place.
// The checker is tests/unit/pages/style-rules.ts; each rule is shown to fail on a bad sample, then the real files are checked.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

import { colourTokens, contrast, luminance, styleProblems } from './pages/style-rules'

const SITE_CSS = 'src/styles/site.css'
const FONT_FILES = ['cormorant-garamond.woff2', 'figtree.woff2']
const site = (): string => readFileSync(SITE_CSS, 'utf8')
const code = (): string => site().replace(/\/\*[\s\S]*?\*\//g, ' ')

const GOOD = `
.zi-root {
  --zi-color-ink: #111111;
  --zi-color-paper: rgb(255 255 255);
  --zi-space-2: 0.5rem;
  color: var(--zi-color-ink);
}
.zi-button:hover, .zi-button:focus-visible { outline: 2px solid var(--zi-color-ink); }
.zi-card > .zi-title + .zi-text { margin: var(--zi-space-2) 0; }
.zi-link[href$=".pdf"]::after { content: " (pdf)"; }
.zi-root .zi-box { &:hover { opacity: 0.9; } &.zi-active { opacity: 1; } }
.zi-a:not(.zi-b, [disabled]) { margin: 0; }
.zi-a { background: color-mix(in srgb, var(--zi-color-ink) 80%, var(--zi-color-paper)); }
.zi-a { animation-name: zi-red; font-family: Tan, serif; color: var(--zi-color-gold); border-color: var(--zi-red); }
.zi-a { background-image: url(data:image/png;base64,AAAA); content: "\\""; margin: 0 }
@media (min-width: 48rem) { .zi-heading { font-size: 2rem; } }
@keyframes zi-fade { from { opacity: 0; } 50% { opacity: 0.5; } to { opacity: 1; } }
@import "tailwindcss/theme.css" layer(theme) prefix(zi);
@import url("tailwindcss/utilities.css") layer(utilities);
@import "tailwindcss/theme" layer(theme);
`

describe('the style checker accepts a stylesheet that follows the rules', () => {
  it('finds nothing wrong with a good sample', () => {
    expect(styleProblems(GOOD)).toEqual([])
  })
  it('does not read a comment as code', () => {
    expect(styleProblems('/* h1 { color: #fff !important; } */ .zi-a { margin: 0; }')).toEqual([])
  })
  it('does not read text inside a string or a url as a colour or a selector', () => {
    expect(styleProblems('.zi-a { content: "red; } h1 { color: #fff"; background-image: url(data:image/png;base64,AAAA#fff); }')).toEqual([])
  })
})

describe('the style checker fails on each bad pattern', () => {
  const bad = (css: string): string => styleProblems(css).join(' | ')

  it.each([
    ['a hex colour', '.zi-a { color: #fff; }', /#fff/],
    ['a long hex colour', '.zi-a { background: #12345678; }', /#12345678/],
    ['rgb()', '.zi-a { color: rgb(0 0 0); }', /rgb\(/],
    ['rgba()', '.zi-a { color: rgba(0, 0, 0, 0.5); }', /rgba\(/],
    ['hsl()', '.zi-a { color: hsl(10 20% 30%); }', /hsl\(/],
    ['oklch()', '.zi-a { color: oklch(0.5 0.1 200); }', /oklch\(/],
    ['color-mix()', '.zi-a { background: color-mix(in srgb, red, blue); }', /color-mix\(|red/],
    ['a colour inside a gradient', '.zi-a { background: linear-gradient(#fff, var(--zi-color-ink)); }', /#fff/],
    ['a colour in a shadow', '.zi-a { box-shadow: 0 1px 2px #000; }', /#000/],
    ['a colour name', '.zi-a { color: white; }', /white/],
    ['a colour name in a border', '.zi-a { border: 1px solid tomato; }', /tomato/],
    ['an upper-case hex colour', '.zi-a { color: #ABCDEF; }', /#ABCDEF/],
    ['an upper-case colour name', '.zi-a { color: WHITE; }', /white/],
    ['a colour name in a text shadow', '.zi-a { text-shadow: 0 0 2px black; }', /black/],
    ['a colour name in a box shadow', '.zi-a { box-shadow: 0 0 2px black; }', /black/],
    ['a colour inside color-mix()', '.zi-a { background: color-mix(in srgb, #fff 50%, var(--zi-color-ink)); }', /#fff/],
    ['a colour after a ; inside a url()', '.zi-a { background: url(data:image/png;base64,AAAA) #fff; }', /#fff/],
    ['a colour in the last declaration, with no semicolon', '.zi-a { color: #fff }', /#fff/],
    ['a colour after an escaped quote in a string', '.zi-a { content: "\\""; color: #fff; content: "x"; }', /#fff/],
    ['a colour inside a media block', '@media (min-width: 40rem) { .zi-a { color: #abc; } }', /#abc/],
    ['a colour in a var() fallback', '.zi-a { color: var(--zi-color-ink, #123456); }', /#123456/],
    ['a colour in an ordinary token', '.zi-root { --zi-shadow: 0 0 2px #000; }', /#000/],
    ['a colour in a non-colour custom property of another rule', '.zi-card { --zi-color-ink: #000; }', /#000/],
    ['a colour in a keyframe step', '@keyframes zi-x { to { color: #123; } }', /#123/],
  ])('rule 1, %s', (_name, css, pattern) => {
    expect(bad(css)).toMatch(pattern)
    expect(bad(css)).toMatch(/outside the tokens/)
  })

  it.each([
    '.zi-a { color: var(--zi-color-ink) !important; }',
    '.zi-a { color: var(--zi-color-ink) ! important; }',
    '.zi-a { margin: 0 !IMPORTANT; }',
    '.zi-a { margin: 0!important }',
  ])('rule 2, !important in %s', (css) => {
    expect(bad(css)).toMatch(/!important/)
  })

  it.each([
    ['a class without the prefix', '.home { margin: 0; }', /home/],
    ['a class with a look-alike prefix', '.zi { margin: 0; }', /\.zi|no \.zi-/],
    ['a class without a dash after zi', '.zimmer { margin: 0; }', /zimmer/],
    ['an upper-case prefix', '.ZI-a { margin: 0; }', /ZI-a/],
    ['a plain class next to a good one', '.zi-a .content { margin: 0; }', /content/],
    ['a plain class on a good compound', '.zi-a.content { margin: 0; }', /content/],
    ['a plain class in :not()', '.zi-a:not(.other) { margin: 0; }', /other/],
    ['an id', '#app { margin: 0; }', /#app/],
    ['a bare attribute', '[data-x] { margin: 0; }', /no \.zi- class/],
    ['a class in a second selector', '.zi-a, .b { margin: 0; }', /\.b/],
    ['a class in a second selector with no space', '.zi-a,.b { margin: 0; }', /\.b/],
    ['a plain class on a nested part', '.zi-a { &.b { margin: 0; } }', /\.b does not/],
    ['a look-alike class on a good compound', '.zi-a.zimmer { margin: 0; }', /\.zimmer does not/],
    ['a look-alike class on its own', '.zimmer { margin: 0; }', /no \.zi- class/],
    ['a class that is only "zi" on its own', '.zi { margin: 0; }', /no \.zi- class/],
    ['a class that is only "zi" on a good compound', '.zi-a.zi { margin: 0; }', /\.zi does not/],
    ['a .zi- class that is only inside an attribute value', '[data-x=".zi-a"] { margin: 0; }', /no \.zi- class/],
    ['a class in a media block', '@media (min-width: 40rem) { .b { margin: 0; } }', /\.b/],
    ['a class in a nested rule', '.zi-a { .b { margin: 0; } }', /b/],
  ])('rule 3, %s', (_name, css, pattern) => {
    expect(bad(css)).toMatch(pattern)
  })

  it.each([
    ['h1', 'h1 { margin: 0; }'],
    ['body', 'body { margin: 0; }'],
    ['a', 'a { color: var(--zi-color-ink); }'],
    ['the universal selector', '* { box-sizing: border-box; }'],
    ['an element after a good class', '.zi-root h1 { margin: 0; }'],
    ['an element child', '.zi-root > p { margin: 0; }'],
    ['an element in a list', '.zi-a, svg { margin: 0; }'],
    ['an element in a list with no space', '.zi-a,svg { margin: 0; }'],
    ['an element with a pseudo-class', 'a:hover { margin: 0; }'],
    ['an element in a media block', '@media (min-width: 40rem) { p { margin: 0; } }'],
    ['an element in a nested rule', '.zi-a { img { margin: 0; } }'],
  ])('rule 4, a bare element selector: %s', (_name, css) => {
    expect(bad(css)).toMatch(/bare element selector/)
  })

  it.each([
    ['the whole package', '@import "tailwindcss";'],
    ['the whole package with a prefix', '@import "tailwindcss" prefix(zi);'],
    ['the whole package in single quotes', "@import 'tailwindcss';"],
    ['the whole package as a url', '@import url("tailwindcss");'],
    ['the base styles', '@import "tailwindcss/preflight.css";'],
    ['the base styles without the extension', '@import "tailwindcss/preflight";'],
    ['the package index', '@import "tailwindcss/index.css";'],
    ['a layered import of the whole package', '@import "tailwindcss" layer(base);'],
    ['the whole package as the last line, with no semicolon', '@import "tailwindcss"'],
  ])('rule 5, %s', (_name, css) => {
    expect(bad(css)).toMatch(/only tailwindcss\/theme and tailwindcss\/utilities/)
  })

  it('rule 5, the old base directive', () => {
    expect(bad('@tailwind base;')).toMatch(/base styles/)
  })

  it('does not mistake another package or a local file for Tailwind', () => {
    expect(styleProblems('@import "./tokens.css"; @import "tailwindcss-animate"; @import url(other.css);')).toEqual([])
  })

  it.each([
    ['@supports', '@supports (display: grid) { h1 { margin: 0; } }'],
    ['@layer', '@layer components { h1 { margin: 0; } }'],
    ['@container', '@container (min-width: 20rem) { h1 { margin: 0; } }'],
    ['a nested @media', '.zi-a { @media (min-width: 20rem) { h1 { margin: 0; } } }'],
    ['code between two comments', '/* one */ h1 { margin: 0; } /* two */'],
    ['a rule after an @import statement', '@import "./a.css"; h1 { margin: 0; }'],
    ['a rule after a declaration without a closing semicolon', '.zi-a { margin: 0 } h1 { margin: 0; }'],
  ])('looks inside %s', (_name, css) => {
    expect(bad(css)).toMatch(/bare element selector/)
  })

  it('does not check selectors in keyframe steps or @font-face, but still checks their colours', () => {
    expect(styleProblems('@keyframes zi-a { 0% { opacity: 0; } 100% { opacity: 1; } }')).toEqual([])
    expect(bad('@font-face { font-family: zi-x; color: #fff; }')).toMatch(/#fff/)
    expect(bad('@font-face { font-family: zi-x; src: url(x.woff2); }')).toBe('')
  })

  it('allows a colour token inside an @theme block, with or without the prefix', () => {
    expect(styleProblems('@theme { --color-ink: #111111; --zi-color-paper: #ffffff; }')).toEqual([])
    expect(bad('@theme { --shadow-a: 0 0 2px #000; }')).toMatch(/#000/)
  })

  it('reports every problem, not only the first', () => {
    const problems = styleProblems('h1 { color: #fff !important; }')
    expect(problems.length).toBeGreaterThanOrEqual(3)
  })
})

describe('the real stylesheet', () => {
  it('is the only stylesheet under src/ and the template one is gone', () => {
    const found: string[] = []
    const walk = (folder: string): void => {
      for (const name of readdirSync(folder)) {
        const path = join(folder, name).replaceAll('\\', '/')
        if (statSync(path).isDirectory()) walk(path)
        else if (/\.css$/i.test(name)) found.push(path)
      }
    }
    walk('src')
    expect(found).toEqual([SITE_CSS])
    expect(existsSync('src/app/(frontend)/styles.css')).toBe(false)
  })

  it('follows the style rules', () => {
    expect(styleProblems(site())).toEqual([])
  })

  it('has the .zi-root wrapper that holds the tokens, and the page layout uses it', () => {
    expect(site()).toMatch(/\.zi-root\s*\{/)
    const layout = readFileSync('src/app/(frontend)/layout.tsx', 'utf8')
    expect(layout).toMatch(/className="zi-root"/)
  })

  it('is loaded by the public layout in place of the template stylesheet', () => {
    const layout = readFileSync('src/app/(frontend)/layout.tsx', 'utf8')
    expect(layout).toMatch(/import ['"]@\/styles\/site\.css['"]/)
    expect(layout).not.toMatch(/['"]\.\/styles\.css['"]/)
  })

  it('has a full set of colour, type and spacing tokens', () => {
    const css = site()
    for (const name of ['ink', 'paper', 'muted', 'line', 'accent', 'focus', 'card', 'soft', 'gold', 'gold-light', 'night', 'night-ink', 'night-muted']) {
      expect(css, `--zi-color-${name}`).toMatch(new RegExp(`--zi-color-${name}:\\s*#[0-9a-f]{6};`, 'i'))
    }
    for (const name of ['--zi-font-body', '--zi-font-display', '--zi-text-base', '--zi-text-xl', '--zi-space-1', '--zi-space-4', '--zi-radius', '--zi-container']) {
      expect(css, name).toContain(`${name}:`)
    }
  })

  it('has the look of the live brand page, measured there on 29 December 2026, and is no stand-in any more', () => {
    const css = site()
    expect(css).not.toMatch(/PROVISIONAL/)
    expect(colourTokens(css)).toMatchObject({
      ink: '#141414', muted: '#6b665e', paper: '#efecec', soft: '#f6f3ee', card: '#ffffff',
      gold: '#c9a96e', 'gold-light': '#d8bb85', night: '#0e0e0f', 'night-ink': '#f4efe6',
    })
    expect(css).toMatch(/--zi-font-display: zi-cormorant, 'Cormorant Garamond', 'Times New Roman', Georgia, serif;/)
    expect(css).toMatch(/--zi-font-body: zi-figtree, Figtree, /)
  })

  it('is plain text: no byte that is not ASCII, no tab, no carriage return', () => {
    const css = site()
    expect([...css].filter((char) => char.charCodeAt(0) > 126 || char === '\t' || char === '\r')).toEqual([])
  })

  it('loads nothing from another site, and no file but the two fonts beside it', () => {
    expect(code()).not.toMatch(/https?:|url\(\s*['"]?\s*(\/|data:)/i)
    expect([...code().matchAll(/url\(([^)]*)\)/gi)].map(([, address]) => address)).toEqual(FONT_FILES.map((file) => `'./fonts/${file}'`))
  })
})

describe('the two fonts of the live brand page (free fonts, SIL Open Font License)', () => {
  const faces = (): string[] => code().match(/@font-face\s*\{[^}]*\}/g) ?? []

  it('there are two, named zi-, so that they never mix with a font of the same name in the store theme', () => {
    expect(faces().map((face) => /font-family:\s*([^;]+);/.exec(face)?.[1])).toEqual(['zi-cormorant', 'zi-figtree'])
  })

  it('shows the text at once in a font the visitor has, and covers every weight the tokens ask for', () => {
    for (const face of faces()) expect(face).toMatch(/font-display: swap;/)
    const [display, body] = faces().map((face) => /font-weight:\s*([\d ]+);/.exec(face)![1].split(' ').map(Number))
    const token = (name: string): number => Number(new RegExp(`--zi-weight-${name}: (\\d+);`).exec(code())![1])
    expect(display).toEqual([token('display')])
    for (const name of ['body', 'strong']) {
      expect(token(name)).toBeGreaterThanOrEqual(body[0])
      expect(token(name)).toBeLessThanOrEqual(body[1])
    }
  })

  it.each(FONT_FILES)('%s is a real, small woff2 file with its licence beside it', (file) => {
    const bytes = readFileSync(join('src/styles/fonts', file))
    expect(bytes.subarray(0, 4).toString('latin1')).toBe('wOF2')
    expect(bytes.length).toBeLessThan(30_000)
    const licence = readFileSync(join('src/styles/fonts', file.replace('.woff2', '-OFL.txt')), 'utf8')
    expect(licence).toMatch(/^Copyright \d{4} .*SIL Open Font License, Version 1\.1/s)
  })

  it('no other file lies in the fonts folder', () => {
    expect(readdirSync('src/styles/fonts').sort()).toEqual(FONT_FILES.flatMap((file) => [file.replace('.woff2', '-OFL.txt'), file]).sort())
  })
})

describe('the classes work together', () => {
  // .zi-text sets every margin to 0 and stands after .zi-container, so on one element it takes the centring away: the
  // legal lines under every page then stood at the left edge of a wide screen.
  it('no element wears .zi-container and .zi-text at once', () => {
    const found: string[] = []
    const walk = (folder: string): void => {
      for (const name of readdirSync(folder)) {
        const path = join(folder, name).replaceAll('\\', '/')
        if (statSync(path).isDirectory()) walk(path)
        else if (/\.tsx$/.test(name)) {
          for (const [, names] of readFileSync(path, 'utf8').matchAll(/className="([^"]*)"/g)) {
            const worn = names.split(/\s+/)
            if (worn.includes('zi-container') && worn.includes('zi-text')) found.push(`${path}: ${names}`)
          }
        }
      }
    }
    walk('src')
    expect(found).toEqual([])
  })

  // tests/e2e/pages/zx-link.spec.ts measures this in a browser, but GitHub does not run the browser tests.
  it('the watch pop-up has the same side space as a page, on a phone and on a wide screen', () => {
    const paddings = (name: string): string[] =>
      [...code().matchAll(new RegExp(`^ *\\.${name} \\{[^}]*?padding: ([^;]+);`, 'gm'))].map(([, value]) => value.split(' ').at(-1)!)
    expect(paddings('zi-container')).toHaveLength(2)
    expect(paddings('zi-sheet')).toEqual(paddings('zi-container'))
  })

  // The contrast table below checks pairs of colours; this checks that the dark block really uses them.
  it('the dark block turns its text light: the country line and the counts too', () => {
    const [block] = site().match(/^\.zi-hero \{[^}]*\}/m) ?? ['']
    expect(block).toContain('background: var(--zi-color-night);')
    expect(block).toContain('color: var(--zi-color-night-ink);')
    const [quiet] = site().match(/^\.zi-hero \.zi-eyebrow,\n\.zi-hero \.zi-text-muted \{[^}]*\}/m) ?? ['']
    expect(quiet).toContain('color: var(--zi-color-night-muted);')
  })

  it('a form field has a border, a white ground, round corners and room inside', () => {
    const [field] = site().match(/^\.zi-field \{[^}]*\}/m) ?? ['']
    for (const rule of ['border: 1px solid var(--zi-color-line);', 'background: var(--zi-color-card);', 'border-radius: var(--zi-radius);', 'padding: var(--zi-space-2) var(--zi-space-4);']) {
      expect(field, rule).toContain(rule)
    }
  })

  it('a link in the dark block is gold, and so is its focus ring: the blue one is too dark there', () => {
    expect(contrast(colourTokens(site()).focus, colourTokens(site()).night)).toBeLessThan(3)
    const [link] = site().match(/^\.zi-hero \.zi-link \{[^}]*\}/m) ?? ['']
    expect(link).toContain('color: var(--zi-color-gold);')
    const [ring] = site().match(/^\.zi-hero \.zi-link:focus-visible,\n\.zi-hero \.zi-button:focus-visible \{[^}]*\}/m) ?? ['']
    expect(ring).toContain('outline-color: var(--zi-color-gold);')
  })
})

describe('the colour tokens keep text readable (WCAG AA)', () => {
  const tokens = (): Record<string, string> => colourTokens(site())

  it('reads the tokens and the contrast maths agrees with the known values', () => {
    expect(luminance('#ffffff')).toBeCloseTo(1, 5)
    expect(luminance('#000000')).toBeCloseTo(0, 5)
    expect(contrast('#000000', '#ffffff')).toBeCloseTo(21, 3)
    expect(contrast('#ffffff', '#000000')).toBeCloseTo(21, 3)
    expect(contrast('#777777', '#ffffff')).toBeCloseTo(4.48, 2)
    expect(Object.keys(tokens())).toEqual(expect.arrayContaining(['ink', 'paper', 'muted', 'accent', 'focus', 'line']))
  })

  it('reads a token written in capitals as lower case, and ignores one that is not a six-digit colour', () => {
    expect(colourTokens('.zi-root { --zi-color-ink: #ABCDEF; --zi-color-x: #abc; --zi-color-y: red; }')).toEqual({ ink: '#abcdef' })
  })

  it('gets each channel and each side of the dark cut-off right', () => {
    expect(luminance('#ff0000')).toBeCloseTo(0.2126, 4)
    expect(luminance('#00ff00')).toBeCloseTo(0.7152, 4)
    expect(luminance('#0000ff')).toBeCloseTo(0.0722, 4)
    expect(luminance('#0a0a0a')).toBeCloseTo(0.00304, 5)
    expect(luminance('#0b0b0b')).toBeCloseTo(0.00335, 5)
    expect(luminance('#646464')).toBeCloseTo(0.12744, 4)
  })

  it.each([
    ['ink', 'paper', 7],
    ['muted', 'paper', 4.5],
    ['accent', 'paper', 4.5],
    ['paper', 'ink', 7],
    ['focus', 'paper', 3],
    ['muted', 'card', 4.5],
    ['muted', 'soft', 4.5],
    ['accent', 'card', 4.5],
    ['accent', 'soft', 4.5],
    ['focus', 'card', 3],
    // The gold-on-dark part (guide 8.4): the block at the top of a brand page, and the gold button.
    ['night-ink', 'night', 7],
    ['night-muted', 'night', 4.5],
    ['gold', 'night', 4.5],
    ['ink', 'gold', 4.5],
    ['ink', 'gold-light', 4.5],
  ])('%s on %s is at least %s to 1', (foreground, background, wanted) => {
    const found = tokens()
    expect(contrast(found[foreground], found[background])).toBeGreaterThanOrEqual(wanted)
  })
})

describe('the shadcn mapping (components.json)', () => {
  const config = (): {
    tailwind: { css: string; prefix: string; config: string; cssVariables: boolean }
    aliases: Record<string, string>
    rsc: boolean
    tsx: boolean
  } => JSON.parse(readFileSync('components.json', 'utf8'))

  it('uses the prefix zi, the one stylesheet, and no Tailwind config file', () => {
    expect(config().tailwind.prefix).toBe('zi')
    expect(config().tailwind.css).toBe(SITE_CSS)
    expect(config().tailwind.config).toBe('')
    expect(config().tailwind.cssVariables).toBe(true)
  })

  it('puts the helper in src/components/ui/cn.ts and every shadcn file in src/components/ui/', () => {
    const { aliases } = config()
    expect(aliases.utils).toBe('@/components/ui/cn')
    expect(aliases.ui).toBe('@/components/ui')
    expect(aliases.components).toBe('@/components')
    expect(aliases.hooks).toBe('@/components/ui')
    expect(aliases.lib).toBe('@/components/ui')
  })

  it('never lets shadcn write into Person B\'s src/lib or src/hooks', () => {
    for (const [name, alias] of Object.entries(config().aliases)) {
      expect(alias, name).not.toMatch(/^@\/(lib|hooks)(\/|$)/)
    }
  })

  it('matches the tsconfig alias "@/*" = "./src/*", so each alias lands under src/', () => {
    const tsconfig = JSON.parse(readFileSync('tsconfig.json', 'utf8')) as { compilerOptions: { paths: Record<string, string[]> } }
    expect(tsconfig.compilerOptions.paths['@/*']).toEqual(['./src/*'])
  })

  it('keeps the prefix in step with the stylesheet: its wrapper class and its own classes all start with the same prefix', () => {
    const prefix = config().tailwind.prefix
    expect(code()).toContain(`.${prefix}-root`)
    // A file's address is no class: './fonts/figtree.woff2' would read as the class "woff2".
    for (const found of code().replace(/url\([^)]*\)/g, '').matchAll(/\.([a-z][\w-]*)/g)) {
      expect(found[1], found[0]).toMatch(new RegExp(`^${prefix}-`))
    }
  })
})
