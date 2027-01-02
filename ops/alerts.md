# Logs and alerts (B-3.4)

Owner of this file: Person B. Code: `src/server/monitoring/` (the daily run: `daily.ts`, `readers.ts`) and
`src/app/api/cron/monitoring/` (the route). Tests: `tests/unit/monitoring.test.ts`, `monitoring-readers.test.ts`,
`monitoring-daily.test.ts`, `cron-monitoring-route.test.ts`; database test `tests/integration/monitoring-readers.int.test.ts`.

## The daily run (built 2 January 2027, not scheduled)

`GET /api/cron/monitoring` is the address the host's scheduler calls once a day. It follows `GET /api/cron/fx` (B-3.3):

- **Who may call it:** only a request with `Authorization: Bearer <CRON_SECRET>` (Vercel's cron sends it). Anyone else
  gets `403 {"status":"refused"}` and nothing runs; the database is not even opened. While `CRON_SECRET` is empty or
  shorter than 16 characters, everyone is refused (one line in the host's log says so, once).
- **What it does:** `runDailyMonitoring(process.env, { payload })` builds the checks of the table below from the real
  readers and runs them (`runChecks`), sending every alert through the channel of the next section.
- **What it answers:** counts only, never an alert text, a setting or an error text, and never cached (`Cache-Control:
  no-store`). `200 {"status":"ok","checks":N,"alerts":N,"failedChecks":0}`; `502 {"status":"checks-failed",...}` when a
  check could not run (its own critical alert was sent); `500 {"status":"failed"}` when the run could not start at all
  (for example the database was unreachable). The host's log gets only the error's code.
- **Readers** (`src/server/monitoring/readers.ts`): `listShownPhotos` reads the photos table 500 rows at a time and keeps a
  photo only when the pages may show it: permission `public_credited` or `cleared`, a credit line and a source link
  (rule R9), and its watch and the watch's brand are active. `countEnquiryClicks` counts the leads of the kind
  `enquiry` from yesterday 00:00 UTC up to, not including, today 00:00 UTC; a sell click or a quote request never counts.
- **A setting that cannot be read never stops the run:** a `ZI_CLICK_BASELINE_PER_DAY` that is not a positive number gives
  ONE critical alert `monitoring-settings` naming it (never its value), the click check is left out for that run and the
  photo check still runs; a bad `ZI_SHOP_FILES_PREFIX` gives the same kind of alert and the photo check runs without the
  folder limit.
- **Known limit:** the photo check asks the addresses in the same order every day and stops asking new ones after 120
  seconds. On a very long catalogue the same first addresses would be asked every day; rotate the start when the
  catalogue grows (open, not needed yet).
- **Not switched on:** there is no entry in `vercel.json`. The route does nothing until the owner's yes (AP-28) and the
  entry; see "Held" below.

## What is checked

| Check (`name`) | Raises | Severity | Input |
|---|---|---|---|
| `photo-addresses` | ONE alert per run when any stored photo address stops answering: not https, not on cdn.shopify.com (or outside the shop's folder when `ZI_SHOP_FILES_PREFIX` is set), no answer within 10 seconds, a redirect, an answer other than exactly 200, or an answer that is not an image (the photo-link rule of A-1.5). The alert names up to 20 addresses (without any query or login part) with their watches and counts the rest. | warning | the photos the pages may show; each address is asked once (HEAD, GET when HEAD is refused), six at a time; an address outside cdn.shopify.com is never fetched |
| `photo-addresses`, time budget reached | the same alert also counts the addresses not checked: no new address is asked after 120 seconds, so a slow CDN cannot hold the run past the host's time limit | warning | none |
| `enquiry-clicks` | ONE alert when yesterday's stored enquiry clicks (B-2.2, a whole UTC day) are below half of the daily baseline | critical | `ZI_CLICK_BASELINE_PER_DAY`: the daily average of the seven baseline days of B-3.1 (`ops/checks/baseline-enquiry-clicks.md`) |
| `enquiry-clicks` without a baseline | ONE warning every run until the baseline is set, so the check is never silently off | warning | none |
| `importer-runs` (A-5.7) | ONE alert per importer run of yesterday (UTC) that failed or never finished (critical) or was blocked (warning), naming the run, brand and source | critical / warning | the `import-runs` table |
| `importer-quota` (A-5.7) | ONE alert per site whose requests today reached 80% of its daily limit (500 unless the source says otherwise) | warning | `ZI_IMPORTER_THROTTLE_FILES`: the importers' `throttle.json` files, separated by commas |
| `importer-quota` without the throttle files | ONE warning every run ("The importers' daily quota cannot be seen"). **Open:** the throttle files are on the computer that runs the Python importers, not on the web host, so once the daily run is scheduled there this warning comes every day. Before the run is scheduled (B-5.2), Person A and the owner decide where this check runs | warning | none |
| `importer-market` (A-5.7) | ONE alert per market lookup of yesterday that a human check stopped, naming the brand and the reason | warning | the `lookup-log` table |
| any check that throws | ONE alert naming the check and the kind of error; the error's text (it can hold a database host or a query) goes only to the log line `monitoring_check_failed`; the other checks still run | critical | none |

Phase 5: Person A's A-5.7 exports `importerChecks` (the three `importer-` rows above) in the same shape; B-5.7
registered them in `src/server/monitoring/checks.ts` (tests: `tests/unit/monitoring-importer-checks.test.ts`).

## How an alert is sent

`sendAlert(alert)` in `src/server/monitoring/notify.ts` is the one sender (contract C7). The daily run gets it as
`alertSender(process.env, payload)`, which picks the channel from the settings. Every alert is always written to the
log as one line, then sent to the channel:

| Setting | Channel |
|---|---|
| `ZI_ALERTS` empty or anything but `email` (now: switched off until AP-20 and AP-28) | the host's log only |
| `ZI_ALERTS=email`, `ZI_ALERT_EMAIL_TO=<one address>`, and the email service of B-2.4 set up (`RESEND_API_KEY`, `ZI_EMAIL_FROM_ADDRESS`) | also an email through that service; subject `[Zeus Independent alert] <title>`, one line of at most 150 characters |

The guide names email through the service of B-2.4 as the default channel. It stays switched off until the owner's
yes for the email key (AP-20) and for the production host (AP-28); then the owner sets the three names above.

- An email counts as sent only when the email service gives back its id. A refused or unconfirmed send never stops
  the run; it is logged as `monitoring_alert_not_sent`.
- A bad alert setting (for example `ZI_ALERTS=email` without an address, or without the email service) never stops
  the run either: it is logged at once as `monitoring_settings_invalid`, the alerts go to the log, and the first alert
  of the run is preceded by one critical alert `monitoring-settings` that names the setting (never its value).
- At most 10 alerts are sent one by one in a run; the rest are folded into one alert that names them, so a noisy check
  cannot use up the email quota that password resets share.
- A paid monitoring tool is not used; it needs the owner's yes inside the written monthly limit (AP-10, AP-28; rule R12).

## The log format

One JSON line per event, time, level and event first (a field can never overwrite them):

```json
{"time":"2026-12-23T06:00:00.000Z","level":"warn","event":"monitoring_alert","check":"photo-addresses","severity":"warning","title":"1 photo address stopped answering","detail":"https://cdn.shopify.com/s/files/1/0001/2345/6789/gone.jpg (HTTP 404; watch sample-watch)","channel":"log"}
```

Events: `monitoring_alert` (with the detail), `monitoring_alert_not_sent`, `monitoring_check_failed` (the reason, at
most 500 characters), `monitoring_settings_invalid`, `monitoring_run` (checks, alerts, failedChecks; level `error` when
a check could not run). Every text keeps at most 50 lines, each cut to 2,000 characters; an email address in it is
replaced by `<address>` (a photo address holding an `@` is replaced too) and a free-standing phone number by
`<number>` (digits inside a file name, an address or a watch reference stay). The same cleaning is applied to the
alert email. No line holds a password or key.

## What to do when an alert arrives

- **photo-addresses:** open each named address. A photo removed at its source is taken down in the admin (the photo
  take-down, rule R9) until a new permitted photo is found; a passing fault (the host was down) needs nothing.
  Addresses "not checked (time budget reached)" mean the CDN was slow: check again the next day.
- **enquiry-clicks:** open the site, press an Enquire button and check the click is stored (`/admin`, leads table);
  check the GA4 event `zi_enquiry`; compare with B-3.9's seven-day watch after go-live.
- **no baseline:** finish B-3.1 and set `ZI_CLICK_BASELINE_PER_DAY` in the host's settings.
- **a check could not run:** read the `monitoring_check_failed` line of that run in the host's log; most often the
  database was unreachable at that moment.
- **monitoring-settings:** correct the named setting in the host's settings.

## Held (not switched on)

| Item | Approval |
|---|---|
| The cron entry in `vercel.json` (its own pull request) and the standing credential `CRON_SECRET`, entered by the owner in the host's settings. The route and the wiring of the checks exist since 2 January 2027 (see "The daily run"); the schedule row is in `ops/schedules.md` | AP-28 |
| A first run on the production host against the real database (so far the route is proven with stand-ins and the two readers on the test database in the GitHub checks; never on the host) | AP-28, AP-6 |
| The baseline value | B-3.1 (AP-3, AP-21) |
| `ZI_ALERTS=email` and `ZI_ALERT_EMAIL_TO` in the host's settings, and the email key | AP-20, AP-28 |
| Done-when: a broken photo link and a simulated drop in clicks each produce one alert to the chosen channel, on the production host | AP-28 |
