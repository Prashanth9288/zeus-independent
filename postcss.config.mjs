// A-2.1: Tailwind 4 runs through PostCSS. It only acts on the stylesheet that asks for it, src/styles/site.css.
const config = {
  plugins: {
    '@tailwindcss/postcss': {},
  },
}

export default config
