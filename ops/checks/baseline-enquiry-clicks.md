# Enquiry clicks before go-live: the seven-day baseline (B-3.1)

**State: not recorded.** Needs the owner's yes to AP-3 and AP-21 and read access to the owner's Google Analytics.

The number is used twice: the daily alert (B-3.4) warns when enquiry clicks fall below half of it, and the seven-day watch
after go-live (B-3.9) compares with it.

## How to record it

1. The owner gives Person B **Viewer** access to the Google Analytics property of the live site. Nothing more is needed.
2. In Google Analytics: **Explore > Blank**. Rows: **Date**. Values: **Event count**. Filter: **Event name** exactly
   matches `zi_enquiry`. Period: seven full days in a row, ending yesterday at the latest.
3. Copy the seven numbers into the table. A day without a row counts as 0: write 0, do not leave it out.
4. Average = the sum divided by 7. The owner enters it in the host's settings as `ZI_CLICK_BASELINE_PER_DAY`.
5. Save a screenshot of the report outside the repository and name it in the evidence file.

Only counts go into this file: no visitor, no address, no account name.

## The counts

| Day | Date | `zi_enquiry` count |
|---|---|---|
| 1 | not recorded | |
| 2 | not recorded | |
| 3 | not recorded | |
| 4 | not recorded | |
| 5 | not recorded | |
| 6 | not recorded | |
| 7 | not recorded | |
| | **Average a day** | |

Recorded by: ______ on ______. Time zone of the property: ______. Anything unusual in the week (a sale, a fault, an
advert): ______

## Before you trust the number

- **Too old?** If go-live (A-3.5) is more than four weeks after day 7, record seven new days and use those.
- **Two different counters.** Google Analytics misses visitors who refuse cookies or block it; the app stores every click
  itself. So the app's own count will normally be somewhat higher than this baseline. That makes the alert a little late,
  never a false alarm. After a month of stored clicks, replace the number with the app's own average.
- **Different days.** The app counts whole UTC days, Google Analytics days in the property's own time zone. Over seven
  days this hardly matters.
- **A very small average** (under about 5 a day) makes "half of it" pure chance. Tell the owner, and judge by the week.
