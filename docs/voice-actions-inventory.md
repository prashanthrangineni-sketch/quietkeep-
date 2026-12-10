# Voice actions for every screen — inventory (master plan H1 / H2)

*4 December 2026. Kept true by `tests/screen-actions.test.mjs`: the test fails
if a screen is added to `src/app` without a line here, or a screen action is
added to `src/lib/screen-actions.js` without being named here.*

## How a spoken sentence reaches a screen

Aaria tries these in order (`src/lib/context/aaria.jsx`, `submit`):

1. **SOS** — the whole sentence is an SOS word: countdown / Emergency screen.
2. **Open a screen** — "open bills", "show my health" (`src/lib/aaria-router.js`).
3. **Screen action** — a screen's main action, done with the screen's own button
   code (`src/lib/screen-actions.js` + `useScreenVoiceAction`). New on 4 Dec.
4. **The brain** — everything else: reminders, notes, expenses, calls,
   messages, business voice, Drive Mode, nearby shops (`/api/voice/capture`).

### Safety (unchanged rule, one table: `src/lib/action-levels.js`)

| Level | What a screen action may do |
|---|---|
| read_back | `do` — done at once and said back; or `prefill` — the form opens filled in, Save is a tap |
| spoken_yes | `confirm` — a Yes / No bar on the screen, nothing written until Yes is tapped; or `prefill` |
| pin | `gate` — only the screen's own PIN prompt opens |
| never | not allowed |

Money moving, sharing location and calling unknown numbers are **not** screen
actions. Those sentences go to the brain, where the fingerprint gate is (and
PR #301 makes the server check the fingerprint proof). Screen actions are
skipped in Drive Mode (`/drive`, `/driving`, `/ride`): nothing there may invite a tap.

## Wave 1 (H1) — most-used personal screens

| Screen | Main actions | By voice | Action id (level, mode) |
|---|---|---|---|
| `/health` | log water, sleep, exercise; see today and streak | "log 3 glasses of water", "I slept 7 hours", "I walked for 30 minutes", "how is my health" | health_log_water, health_log_sleep, health_log_exercise (read_back, do); health_read (read_back, do) |
| `/mood` | log a mood; see the week | "I'm feeling great", "log my mood as okay", "how has my mood been this week" | mood_log (read_back, do); mood_read (read_back, do) |
| `/bills` | add a bill; mark paid; see what is due | "which bills are due", "add electricity bill of 1200 due on 5th", "mark electricity bill paid" | bills_read (read_back, do); bill_add (spoken_yes, prefill); bill_mark_paid (spoken_yes, confirm) |
| `/family` | invite; see members; share location | "who's in my family", "invite amma@example.com to my family"; "share my location" goes to the brain (fingerprint) | family_read (read_back, do); family_invite (spoken_yes, prefill) |
| `/kids` | kids mode on/off; add a child | "turn on kids mode", "turn off kids mode" (PIN prompt only), "add a kid named Aarav" | kids_mode_on (read_back, do); kids_mode_off (pin, gate); kid_add (read_back, prefill) |

## Wave 2 (H2) — the rest of the personal screens named in the plan

| Screen | Main actions | By voice | Action id (level, mode) |
|---|---|---|---|
| `/messages` | read who wrote; requests | "any new messages", "show my requests" (accept/decline stay taps) | messages_read (read_back, do); message_requests_open (read_back, do) |
| `/smart-home` | device setup guides | "how do I connect Alexa", "set up my smart plug" | smart_home_guide (read_back, do) |
| `/news` | headlines by category | "read the news", "read business news" | news_read (read_back, do) |
| `/documents` | add; filter; expiring soon | "which documents are expiring", "show my insurance documents", "add a document" | documents_read (read_back, do); documents_filter (read_back, do); document_add_open (read_back, prefill) |
| `/camera` | take a photo; gallery | "take a photo", "show my photos" | camera_open (read_back, do); gallery_open (read_back, do) |

## Every other screen

"Open" = reachable with "open …" (step 2). "Brain" = its main actions are
already voice intents in `/api/voice/capture` (step 4).

| Screen | Main actions | How voice reaches it |
|---|---|---|
| `/` | landing page | not an in-app screen |
| `/dashboard` | today's keeps, quick add | Open; adding = Brain (reminder / note / task) |
| `/dashboard/engine-health` | engine status (staff) | not by voice: internal |
| `/reminders` | add, change, delete reminders | Open; Brain (reminder, "change it to 6", delete with spoken yes) |
| `/calendar` | events, festivals | Open; Brain (meeting / reminder with a date) |
| `/memories` | saved memories | Open; Brain (note) |
| `/finance` | expenses, budgets | Open; Brain (expense, spoken yes) |
| `/finance/import` | import a statement | Open finance, then tap: picking a file is a tap |
| `/contacts` | call / message saved people | Open; Brain (contact: spoken yes; unknown number: fingerprint) |
| `/contact` | contact form to Pranix | not by voice: a web form |
| `/messages/[conversationId]` | one chat | Open messages; message text is typed (others may hear) |
| `/messages/compose` | write a message | Brain (message to a saved contact: spoken yes) |
| `/messages/new` | start a chat | Open messages; choosing a person is a tap |
| `/trips` | trip plans | Open; Brain (trip) |
| `/geo` | saved places | Open; Brain (place reminders: "milk on the way home") |
| `/nearby` | shops near me | Brain/reflex ("where can I get Dolo near me") |
| `/driving` | driving mode | Open; Drive voice (save record, hazards, stay awake) |
| `/drive` | Drive Mode | Open; Drive voice (H4) |
| `/drive/proof` | proof rides | Open drive; test tool, taps |
| `/drive/stats` | ride stats | Open drive; read on screen |
| `/ride` | ride session | Drive voice (H4) |
| `/warranty` | warranties | Open; Brain (document) |
| `/sos` | SOS contacts and button | Open; SOS word (step 1) — never blocked |
| `/emergency` | emergency screen | Open; SOS word (step 1) |
| `/daily-brief` | today's brief | Open; Brain (app queries: "what's on today") |
| `/connectors` | weather, prices, links | Open; Brain (app queries: "weather today") |
| `/compass` | compass / qibla | not by voice: needs the phone held flat |
| `/subscription` | plans, codes | Open; paying is never by voice (fingerprint + Razorpay screen) |
| `/pricing` | public prices | not an in-app screen |
| `/profile` | name, photo | Open; changing the account is never by voice (action level `account_change`) |
| `/settings` | all settings | Open; changing settings is a tap |
| `/settings/voice` | voice and wake word | Open |
| `/settings/voice/teach` | teach Aaria your voice | Open voice settings; recording is a tap (consent) |
| `/settings/learning` | what Aaria learned | Open settings; deleting an item is a tap |
| `/more` | all features | Open |
| `/ask-aaria` | chat with Aaria | Open; it is the brain |
| `/voice` | voice capture page | it is the brain |
| `/aaria-stage` | choose Aaria's face | Open settings; picking a face is a tap |
| `/aaria-consent` | voice consent | not by voice: consent is a tap, on purpose |
| `/onboarding` | sign-up steps | not by voice: sign-up |
| `/login` | sign in | not by voice: sign-in |
| `/auth/confirm` | email link landing | not by voice: sign-in |
| `/auth/verify` | code check | not by voice: sign-in |
| `/biz-login` | business sign-in | not by voice: sign-in |
| `/delete-account` | delete account | never by voice (action level `delete_all`) |
| `/lifecycle` | keep life cycle (internal) | not by voice: internal |
| `/caller-context` | who is calling | shown by the phone during a call; nothing to say |
| `/audit` | audit trail | not by voice: internal |
| `/admin` | admin | not by voice: internal |
| `/design/aurora` | design preview | not by voice: internal |
| `/offline` | offline notice | nothing to do |
| `/share/[token]` | shared item link | not by voice: opened from a link |
| `/s/[shop]` | a shop's public page | not by voice: opened from a QR / link |
| `/guides` | help guides | not an in-app screen |
| `/guides/[slug]` | one guide | not an in-app screen |
| `/about` | about | not an in-app screen |
| `/brand` | brand page | not an in-app screen |
| `/business` | business landing page | not an in-app screen |
| `/privacy` | privacy policy | not an in-app screen |
| `/terms` | terms | not an in-app screen |
| `/refunds` | refund policy | not an in-app screen |
| `/trust` | trust page | not an in-app screen |
| `/waitlist` | waitlist form | not an in-app screen |
| `/b/dashboard` | shop today | Open; Brain (business voice, H3) |
| `/b/invoices` | invoices | Open; Brain (invoice: spoken yes, screen check) |
| `/b/customers` | customers | Open; Brain (khata by customer name) |
| `/b/customers/import` | customers | Open only (pick a file by hand; nothing is added by voice) |
| `/b/inventory` | stock | Open; Brain (stock: spoken yes; "how much sugar is left") |
| `/b/ledger` | khata | Open; Brain (ledger credit / debit: spoken yes) |
| `/b/collections` | dues | Open; Brain (app queries) |
| `/b/team` | staff | Open |
| `/b/tables` | restaurant tables | not by voice yet: tap from More (restaurants only) |
| `/b/tables/[id]` | one table's order | not by voice yet: tap a table |
| `/b/kitchen` | kitchen tickets | not by voice yet: tap from More (restaurants only) |
| `/b/kitchen/ticket/[id]` | print one kitchen ticket | not by voice: printing is a tap |
| `/b/team/invite` | invite staff | Open team; sending an invite is a tap |
| `/b/attendance` | attendance | Open; Brain (attendance: spoken yes) |
| `/b/payroll` | payroll | Open; Brain (draft pay summary; paying is never by voice) |
| `/b/tasks` | tasks | Open; Brain (task) |
| `/b/reports` | reports | Open |
| `/b/reports/gstr-3b` | GST summary | Open reports; read on screen |
| `/b/compliance` | licences, GST dates | Open; Brain (compliance) |
| `/b/scan` | scan and pay | Open; taking payment is a tap (money) |
| `/b/counter` | counter sales | Brain (sale: spoken yes) |
| `/b/closing` | day closing | Open business; counting cash is a tap |
| `/b/chat` | business chat | Open |
| `/b/geo` | field staff map | Open |
| `/b/more` | business menu | Open |
| `/b/join` | join a shop | not by voice: opened from an invite link |
| `/b/onboarding` | shop set-up | not by voice: sign-up |

## Phone checks still needed (proof before "done")

On the phone, with Aaria's dock, one sentence per action id above (wave 1
first). Each should be seen working once: the right screen opens, the action
happens (or the form / Yes-No / PIN prompt shows), and Aaria says the result.
