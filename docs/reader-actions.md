# Reader actions

Sign in to LeeScoop as a moderator or administrator, then open
[/api/reader-actions](https://leescoop.com/api/reader-actions) in the same browser.
The JSON report covers today and the previous 29 days in Fort Myers local time.
Today is incomplete. Missing rows mean no recorded actions.

| Action | What it measures |
| --- | --- |
| `highlight_arrival` | A load of the weekend highlights page, from any source |
| `highlight_story` | A click on a weekend pick's headline, art or details link |
| `highlight_organizer` | A click straight through to an organizer from that page |
| `story_open` | An article page load, from any source |
| `organizer` | A click on the event website button in an article |
| `calendar` | A calendar download link click |
| `directions` | A directions link click |

Compare complete weekends. Divide weekend detail clicks and direct organizer clicks
by highlight loads to see clicks per load. These counts can exceed one click per
load. They cannot identify Reddit referrals, unique people, completed bookings,
or which articles readers opened after visiting the guide. Reloads and automated
traffic can add counts. Privacy preferences, disabled JavaScript and network
failures can reduce them.

## Operation and privacy

The deferred first-party script sends one fixed action name in the
`X-Reader-Action` header of a bodyless POST. It omits credentials and referrers,
uses no browser storage and skips Do Not Track and Global Privacy Control.
The API also respects the corresponding request headers. Counting never requires
sign-in and a failed request does not block a link or trigger a retry.

The Pages Function uses the existing `DB` D1 binding. It creates
`reader_actions_daily` when first needed, then atomically increments one row
per local day and action. Its only fields are `day`, `action` and `count`.
The report's 30-day window does not delete older aggregate rows. This feature
stores no raw events, identifiers, IP addresses, URLs or user agents. Hosting
provider request logs are separate. The read endpoint uses the existing moderator
session and disables caching.

Run `node scripts/test_reader_actions.mjs` with Node 24 to test the API, D1
queries against in-memory SQLite, role checks and browser behavior. On a deployed
site, a signed-out GET returns 401. To check POST availability without adding a
count, send a POST with `DNT: 1` and expect 204.
