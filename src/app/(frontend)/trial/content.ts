// A-2.2: the THROW-AWAY trial of Shopify's App Proxy. Delete this folder once A-2.10 has used it.
// It reads no data. The same fixed words and classes serve both kinds of answer, so the two can be compared.

export const trialOn = (): boolean => process.env.ZI_PROXY_TRIAL === '1'

export const TRIAL_TITLE = 'ZI trial page'
export const TRIAL_DESCRIPTION = 'A description set by the app, to see whether the store passes it on.'

/** Fixed text only: nothing from a request is ever written in, because the store runs any Liquid it is given. */
export const TRIAL_HTML = `<div class="zi-root" data-zi-trial>
<div class="zi-container zi-stack">
<h1 class="zi-heading">Zeus Independent trial page</h1>
<p class="zi-text">A throw-away page with no data. It is used to see what the store does with the app's pages.</p>
<p class="zi-text"><a class="zi-link" href="/trial">A link written from the site's root</a></p>
<p class="zi-text"><a class="zi-link" href="trial">A link written from where the page is</a></p>
<p class="zi-text"><a class="zi-link" href="/apps/zi">A link with the store's prefix</a></p>
<p><button class="zi-button" type="button">A button</button></p>
</div>
</div>`
