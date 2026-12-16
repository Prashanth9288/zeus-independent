// A-2.1: the style rules as a pure checker, so each rule can be shown to fail on a bad sample (tests/unit/styles.test.ts).
// It reads the text of one stylesheet and says what is wrong with it. It is a small reader of the CSS this project
// writes (rules, nested rules, @media and similar blocks), not a full CSS parser; the rules it enforces are:
//   1. no colour outside the tokens (a colour code, colour function or colour name anywhere but in a --zi-color-* token);
//   2. no !important;
//   3. no class that does not start with zi-, and no part of a selector without a .zi- class;
//   4. no bare element selector (h1, a, body, * ...);
//   5. no @import of the whole of Tailwind (its base styles would restyle the Shopify theme around our pages): only
//      tailwindcss/theme and tailwindcss/utilities may be imported.

type Declaration = { property: string; value: string }
type ParsedRule = {
  prelude: string
  /** The rule is a token block: the .zi-root rule or an @theme block, where colours may be named. */
  tokens: boolean
  /** Selectors are not checked (keyframe steps are percentages; @font-face has none). */
  anySelector: boolean
  declarations: Declaration[]
}
type Parsed = { rules: ParsedRule[]; statements: string[] }

const CONTAINER_AT_RULES = new Set(['media', 'supports', 'layer', 'container', 'scope'])

const stripComments = (css: string): string => css.replace(/\/\*[\s\S]*?\*\//g, ' ')

type Frame = { rule: ParsedRule | null; anySelector: boolean }

function parse(source: string): Parsed {
  const css = stripComments(source)
  const rules: ParsedRule[] = []
  const statements: string[] = []
  const stack: Frame[] = []
  let text = ''
  let depth = 0
  let quote: string | null = null
  let escaped = false

  const finishPiece = (): void => {
    const piece = text.trim()
    text = ''
    if (piece === '') return
    if (piece.startsWith('@')) {
      statements.push(piece)
      return
    }
    const frame = stack[stack.length - 1]
    const colon = piece.indexOf(':')
    if (!frame?.rule || colon === -1) return
    frame.rule.declarations.push({
      property: piece.slice(0, colon).trim().toLowerCase(),
      value: piece.slice(colon + 1).trim(),
    })
  }

  const open = (prelude: string): void => {
    const parent = stack[stack.length - 1]
    if (prelude.startsWith('@')) {
      const name = (prelude.slice(1).match(/^[a-zA-Z-]+/)?.[0] ?? '').toLowerCase()
      if (CONTAINER_AT_RULES.has(name)) {
        stack.push({ rule: null, anySelector: false })
        return
      }
      const rule: ParsedRule = { prelude, tokens: name === 'theme', anySelector: true, declarations: [] }
      rules.push(rule)
      stack.push({ rule, anySelector: true })
      return
    }
    const anySelector = parent?.anySelector ?? false
    const rule: ParsedRule = { prelude, tokens: prelude === '.zi-root', anySelector, declarations: [] }
    rules.push(rule)
    stack.push({ rule, anySelector })
  }

  for (const char of css) {
    if (quote !== null) {
      text += char
      if (escaped) escaped = false
      else if (char === '\\') escaped = true
      else if (char === quote) quote = null
      continue
    }
    if (char === '"' || char === "'") {
      quote = char
      text += char
      continue
    }
    if (char === '(') depth += 1
    if (depth > 0) {
      text += char
      if (char === ')') depth -= 1
      continue
    }
    if (char === '{') {
      const prelude = text.trim()
      text = ''
      open(prelude)
    } else if (char === '}') {
      finishPiece()
      stack.pop()
    } else if (char === ';') {
      finishPiece()
    } else {
      text += char
    }
  }
  finishPiece()
  return { rules, statements }
}

// The CSS colour names (without "transparent" and "currentcolor", which are not colours of their own).
const COLOUR_NAMES = new Set(
  (
    'aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet brown burlywood cadetblue ' +
    'chartreuse chocolate coral cornflowerblue cornsilk crimson cyan darkblue darkcyan darkgoldenrod darkgray darkgreen darkgrey ' +
    'darkkhaki darkmagenta darkolivegreen darkorange darkorchid darkred darksalmon darkseagreen darkslateblue darkslategray ' +
    'darkslategrey darkturquoise darkviolet deeppink deepskyblue dimgray dimgrey dodgerblue firebrick floralwhite forestgreen ' +
    'fuchsia gainsboro ghostwhite gold goldenrod gray green greenyellow grey honeydew hotpink indianred indigo ivory khaki ' +
    'lavender lavenderblush lawngreen lemonchiffon lightblue lightcoral lightcyan lightgoldenrodyellow lightgray lightgreen ' +
    'lightgrey lightpink lightsalmon lightseagreen lightskyblue lightslategray lightslategrey lightsteelblue lightyellow lime ' +
    'limegreen linen magenta maroon mediumaquamarine mediumblue mediumorchid mediumpurple mediumseagreen mediumslateblue ' +
    'mediumspringgreen mediumturquoise mediumvioletred midnightblue mintcream mistyrose moccasin navajowhite navy oldlace olive ' +
    'olivedrab orange orangered orchid palegoldenrod palegreen paleturquoise palevioletred papayawhip peachpuff peru pink plum ' +
    'powderblue purple rebeccapurple red rosybrown royalblue saddlebrown salmon sandybrown seagreen seashell sienna silver ' +
    'skyblue slateblue slategray slategrey snow springgreen steelblue tan teal thistle tomato turquoise violet wheat white ' +
    'whitesmoke yellow yellowgreen'
  ).split(' '),
)

// color-mix() and light-dark() are not listed: they only combine the colours written inside them, and each of those is
// checked on its own (so color-mix of two tokens is fine, and color-mix with a #fff inside is not).
const COLOUR_FUNCTION = /(?:^|[^\w-])(?:rgb|rgba|hsl|hsla|hwb|lab|lch|oklab|oklch|color)\(/i
const HEX_COLOUR = /#[0-9a-f]{3,8}\b/i
// A property that can hold a colour; a colour name is looked for only in these (so "font-family: Gold Sans" is not caught).
const COLOUR_PROPERTY = /color|background|border|outline|fill|stroke|shadow|decoration|caret|accent|column-rule/

function colourIn(value: string): string | null {
  const bare = value.replace(/url\([^)]*\)/gi, ' ').replace(/"[^"]*"|'[^']*'/g, ' ')
  const hex = bare.match(HEX_COLOUR)
  if (hex) return hex[0]
  const call = bare.match(COLOUR_FUNCTION)
  if (call) return call[0].replace(/^[^a-z]/i, '')
  return null
}

function colourNameIn(value: string): string | null {
  const words = value
    .replace(/url\([^)]*\)/gi, ' ')
    .replace(/"[^"]*"|'[^']*'/g, ' ')
    .replace(/--[\w-]+/g, ' ')
    .toLowerCase()
    .match(/[a-z]+/g)
  return words?.find((word) => COLOUR_NAMES.has(word)) ?? null
}

/** Splits at the top level only (not inside brackets or parentheses). */
function splitTop(text: string, isSeparator: (char: string) => boolean): string[] {
  const parts: string[] = []
  let current = ''
  let depth = 0
  for (const char of text) {
    if (char === '(' || char === '[') depth += 1
    if (char === ')' || char === ']') depth = Math.max(0, depth - 1)
    if (depth === 0 && isSeparator(char)) {
      parts.push(current)
      current = ''
    } else {
      current += char
    }
  }
  parts.push(current)
  return parts.map((part) => part.trim()).filter((part) => part !== '')
}

function selectorProblems(prelude: string): string[] {
  const problems: string[] = []
  for (const selector of splitTop(prelude, (char) => char === ',')) {
    for (const compound of splitTop(selector, (char) => /[\s>+~]/.test(char))) {
      // Text inside [...] is an attribute test, never a class: read it out before anything else is looked for.
      const withoutAttributes = compound.replace(/\[[^\]]*\]/g, '')
      // A nested part (&:hover, &.zi-on) borrows its .zi- class from the rule around it, but its own classes still count.
      if (!compound.startsWith('&')) {
        if (/^[A-Za-z*|]/.test(compound)) problems.push(`bare element selector in "${selector}"`)
        else if (!/\.zi-[A-Za-z0-9_-]/.test(withoutAttributes)) problems.push(`a part of "${selector}" has no .zi- class`)
      }
      for (const found of withoutAttributes.matchAll(/\.(-?[_a-zA-Z][\w-]*)/g)) {
        if (!found[1].startsWith('zi-')) problems.push(`class .${found[1]} does not start with zi- (in "${selector}")`)
      }
    }
  }
  return problems
}

const TOKEN_COLOUR_NAME = /^--(?:zi-)?color-/

/** What is wrong with a stylesheet, one plain sentence each; an empty list means it follows the rules. */
export function styleProblems(source: string): string[] {
  const problems: string[] = []
  if (/!\s*important/i.test(stripComments(source))) problems.push('uses !important')

  const parsed = parse(source)
  for (const statement of parsed.statements) {
    if (/^@tailwind\s+base\b/i.test(statement)) problems.push('loads Tailwind\'s base styles (@tailwind base)')
    const target = statement.match(/^@import\s+(?:url\(\s*)?(?:"([^"]*)"|'([^']*)'|([^\s)"';]+))/i)
    const name = target?.[1] ?? target?.[2] ?? target?.[3]
    if (name !== undefined && /^tailwindcss(?:\/|$)/.test(name) && !/^tailwindcss\/(?:theme|utilities)(?:\.css)?$/.test(name)) {
      problems.push(`imports "${name}": only tailwindcss/theme and tailwindcss/utilities may be imported (never its base styles)`)
    }
  }

  for (const rule of parsed.rules) {
    if (!rule.anySelector) problems.push(...selectorProblems(rule.prelude))
    for (const { property, value } of rule.declarations) {
      if (rule.tokens && TOKEN_COLOUR_NAME.test(property)) continue
      const colour = colourIn(value) ?? (COLOUR_PROPERTY.test(property) ? colourNameIn(value) : null)
      if (colour) problems.push(`colour "${colour}" in "${property}" is outside the tokens`)
    }
  }
  return problems
}

/** The colour tokens of a stylesheet: --zi-color-<name>: #rrggbb. */
export function colourTokens(source: string): Record<string, string> {
  const tokens: Record<string, string> = {}
  for (const found of stripComments(source).matchAll(/--zi-color-([a-z0-9-]+)\s*:\s*(#[0-9a-fA-F]{6})\s*;/g)) {
    tokens[found[1]] = found[2].toLowerCase()
  }
  return tokens
}

const channel = (value: number): number => {
  const unit = value / 255
  return unit <= 0.03928 ? unit / 12.92 : ((unit + 0.055) / 1.055) ** 2.4
}

/** The WCAG relative luminance of #rrggbb. */
export function luminance(hex: string): number {
  const [red, green, blue] = [1, 3, 5].map((start) => parseInt(hex.slice(start, start + 2), 16))
  return 0.2126 * channel(red) + 0.7152 * channel(green) + 0.0722 * channel(blue)
}

/** The WCAG contrast ratio of two #rrggbb colours (1 to 21). */
export function contrast(first: string, second: string): number {
  const [light, dark] = [luminance(first), luminance(second)].sort((a, b) => b - a)
  return (light + 0.05) / (dark + 0.05)
}
