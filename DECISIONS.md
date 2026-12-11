# Decisions

Small calls made while building. The brief's settled decisions are not repeated here, only the gaps it left open.

## Tooling

- **Shared code consumption.** `@frog/shared` compiles with `tsc -b` to `shared/dist` for the server at runtime. The client (Vite) and Vitest alias `@frog/shared` to `shared/src/index.ts`, so no build step is needed in dev or tests. Server dev (`tsx watch`) builds shared once first.
- **Brief path `/shared/schema.ts`** lives at `shared/src/schema.ts` (all shared sources sit under `src/`).
- **zod v3 API** (`zod@3.25`) because it is stable and well understood.
- **React Router v6**, library mode (`BrowserRouter`). No data routers, because nothing is loaded per route.
- **Express 5**, so async handler errors reach the error middleware without wrappers.
- **Node version.** The code runs on Node `>=20.19`. `DEPLOY.md` installs Node 22 LTS because Node 20 reached end-of-life in April 2026. See PLAN.md open questions.

## Data

- **`restore: true` marker** is an optional field on `List` and `Task`. Subtasks also get an optional `deletedAt` so the nightly purge can age them out.
- **`Store.epoch`** (random string) was added next to `schemaVersion`. An import replaces the store and changes the epoch. A client that syncs with an old epoch gets `409` and reloads the full store instead of merging stale data back in. Without this, "import replaces" would be undone by the next device that syncs.
- **Frog vs My Day.** `days[date].frog` holds the Frog. `days[date].myDay` holds the _other_ planned tasks, in order. The frog id never appears in `myDay`. The "full day" hint counts `frog + myDay.length`. Making a new Frog when one exists moves the old one to the top of `myDay`.
- **Carry forward logs `postponed`.** In evening planning, "Tomorrow" logs `postponed { from: today, to: tomorrow }`. Without this, a Frog that is carried forward night after night would never count as "keeps slipping". "Pick a date" logs `postponed { from: previous due or today, to: date }`.
- **Undo of completion** reopens the task and appends `reopened` (history is append-only). Undo of delete is an explicit restore (`deleted: false, restore: true`).
- **Merge tie-break.** When two versions have the same `updatedAt` but different content, the one whose JSON sorts later wins. This makes merge commutative, so the server and every client converge.
- **Archived completed tasks (90 days)** are written to `archive/YYYY.json` and then tombstoned in the live store, so clients drop them on the next sync. The tombstone is purged 30 days later as usual.
- **Drop auto-archive** runs on the server: at boot and nightly at 03:10 in the user's timezone.

## Dates and parsing

- **Weekday tokens** (`^mon`…`^sun`) mean the next occurrence _after_ today. Typing today's weekday gives next week; use `^today` for today. Full names (`^thursday`) also work.
- **Day/month without a year** (`^12oct`, `^12/10`) resolves to whichever of last year, this year, or next year is closest to today. In December, `^5/1` means next January. On 27 Sep, `^12/9` means 12 Sep this year and shows as overdue.
- **`^tom`** also accepts `^tomorrow`.
- **"Due today, not planned"** includes overdue open tasks as well as tasks due today. Otherwise overdue tasks outside My Day would be invisible on the main screen.

## Auth

- **Stateless signed cookie** holding an expiry timestamp, renewed when less than 60 days remain. Signing out clears the cookie on that device. Rotating `SESSION_SECRET` signs out every device.
- **Login rate limit** counts failed attempts only (`skipSuccessfulRequests`): 5 per 15 minutes per IP.
- **Dev defaults.** When `NODE_ENV` is not `production`, missing env gets dev defaults: data in `./.data`, password `frog`, cookie not `Secure`. Production refuses to start without `PASSWORD_HASH` and `SESSION_SECRET`.

## Client

- **Sound.** The chime is synthesised with Web Audio, so there is no audio asset and nothing extra to precache.
- **Notification permission** is requested on the first press of a timer preset, which counts as a user gesture. It is used only for the foreground end-of-timer notification.
- **Task detail** is addressed by `?task=<id>` on the current route, so it overlays any screen and survives reload.
- **Sign out** warns when the outbox has unsynced changes, then clears local data on that device.

## Design system

- **Text on green in dark mode.** The brief says primary buttons have white text on `--frog`. In dark mode `--frog` is `#6FBF93`, and white on it is about 2:1, which fails AA. `--on-frog` is white in light mode and `#0F1A14` in dark mode. `--on-danger` follows the same rule.
- **Non-Start emphasis uses ink, not green.** Green is reserved for Frog UI, Start, the running timer and focus rings. Actions that need weight but aren't Start (Sign in, a dialog's confirm, planning's Next/Finish) use `btn--ink`: `--ink` fill with `--paper` text, the same pair as toasts.
- **`--ink-3` contrast (not changed, flagged).** Dimmed tasks use `--ink-3` as the brief specifies. On `--paper` that is about 2.5:1 in light mode and 3.7:1 in dark mode, below AA for body text. The tokens are kept as written because dimming is a deliberate de-emphasis and the text is still readable. If strict AA matters more, darken `--ink-3` to about `#79827D` (light).

- **Matrix cells are separated by hairlines, not drawn as four cards**, to avoid "identical rounded cards for everything". The phone overview stacks the quadrants below 560px wide (each with its meaning and top 3 tasks) and uses the hairline 2×2 above that.
- **Empty copy for Schedule, Delegate and Drop** (the brief only gives Do): "Nothing scheduled.", "Nobody to wait on.", "Nothing to drop."
- **Ordering inside quadrants and lists** uses the suggestion score for today (then due date, then age), so the most pressing task is always on top without a separate sort setting.
- **Due-date conflict** is a small dialog (bottom sheet on mobile) with a date field, "Change date" and "Keep as is". The move itself is applied at once (flags set), so "Keep as is" just leaves the task in Do until the date moves out of the window.
- **Swipe actions** are Start (green, it is a Start action), My Day and More (opens the task actions sheet, which includes Change quadrant), on ink.

## Deployment

- **Build on the laptop, not the server (changes the brief's `deploy.sh`).** The brief's script pulls and builds on the VPS. The VPS is a shared 1 vCPU / 1 GB box, and the Vite build can briefly need hundreds of MB. So `deploy.sh` builds, typechecks and tests locally, then uploads a ~400 KB release. The server runs `npm ci --omit=dev -w server` (77 runtime packages) and restarts. Measured runtime use is about 70 MB. The systemd unit caps Frog at `MemoryMax=300M` so it can't squeeze the other services.
- **No git clone on the server.** Releases are unpacked into `/srv/frog/releases/<utc-stamp>-<commit>` and `/srv/frog/app` is an atomic symlink switch. The last 5 are kept. A failed health check rolls back automatically. The server needs no GitHub credentials.
- **One script, several actions.** `deploy.sh` (release, password, status, rollback, tunnel, https, backup) runs on the laptop and sends `remote.sh` over SSH. Both are idempotent, so there is no separate server-setup script.
- **Password never leaves the laptop.** `deploy.sh password` hashes locally and sends only the bcrypt hash.
- **Server address is not committed.** `FROG_HOST` lives in the git-ignored `deploy/deploy.env`.
- **Certificates** use `certbot certonly --nginx`, and then the full site from `nginx.conf.template` is enabled only if `nginx -t` passes. The template uses `listen 443 ssl http2` because Ubuntu 24.04 ships Nginx 1.24 (`http2 on;` needs 1.25.1).
- **Before a domain exists:** `deploy.sh tunnel` uses Frog at `http://localhost:3080` over SSH. Frog is not exposed on the bare IP over plain HTTP, because the session cookie is `Secure` and the password would cross the network unencrypted.
- **Off-server backups** use `scp` (`deploy.sh backup`) because Git Bash on Windows has no rsync. The brief's rsync command is in DEPLOY.md for macOS, Linux and WSL.

## After launch (feedback)

- **Quick add follows the screen.** Tasks used to land in the default list (Personal) unless `@list` was typed, even when adding from inside another list. Now the defaults come from the screen: a list view adds to that list, My Day adds to My Day, and the Agenda's day view sets that day as the due date. A list picker (and a My Day toggle on My Day) sits under the input so the destination is always visible and can be changed; `@list`, `+` and `^date` still override it. The Settings default list applies everywhere else.
- **Row actions (⋯).** Every task row has a ⋯ button that opens one sheet: Edit details, Add to / Remove from My Day, Change quadrant, Due date, Move to list and Delete (undo via toast). Moving to another list also has undo. On desktop, `E` opens it for the selected task and `Delete`/`Backspace` deletes it (with undo).
- **Agenda (Day / Week).** A fourth tab. Each day lists tasks due that day, tasks planned into that day's My Day (Frog first) and Delegate follow-ups; open before done. Overdue open tasks show on top while today is in range. Weeks start on Monday. Rows show their list name because rows from every list mix here. Range and date live in the URL (`/agenda?view=week&date=…`).

- **Borrowed from Microsoft To Do.** Rows show their list name wherever lists mix (My Day, Matrix, Agenda, search, Completed). The sidebar shows open counts for My Day and each list. My Day has a collapsible "Completed" section and "From earlier days": open tasks from the last 14 days' My Days that aren't in today's (tasks already due show under "Due today, not planned" instead), each with Add to My Day, plus Add all. Not borrowed: a star on each row (in Frog, importance decides the quadrant and most tasks are important, so the star would be on almost everything), background images, shared lists, assigned-to-me and flagged email (single user, no Outlook).

- **List sorting.** A list's open tasks default to **Recently updated** (newest `updatedAt` on top, so a task you just edited or added jumps up). Also Priority (the original quadrant groups), Due date (dated first, soonest on top) and Name (natural order: "Task 9" before "Task 10"). The choice is per device (localStorage), shared by all lists.
- **Long pages.** Each screen's header (and quick add, and the list toolbar) is sticky, with a content-width hairline that appears once the page scrolls. Secondary lists that can grow without limit scroll inside a capped box instead of stretching the page: Completed (list and My Day), From earlier days, Due today not planned, Overdue and each day in the Agenda week. The main list keeps normal page scrolling. Matrix cells and the task panel already scrolled on their own.
- **Deep links wait for the first sync.** Opening `/lists/<id>` for a list made on another device used to redirect to Lists before the first sync brought it in; it now waits until that sync has finished.

- **Repeating tasks.** A task can carry `repeat` (`unit` day/week/month/year, `every` 1–365, optional `weekdays` for weeks, `anchor` date). It is optional on the schema, so older stores validate and no migration is needed. A series is one open task: completing it marks that one done (it leaves the series, `repeat: null`) and creates the next with the same title, list, flags, notes and steps (unticked), due on the next occurrence after the old due date, skipping any already in the past. Undo removes the spawned task and reopens the original with its repeat. Occurrences count from the anchor, so "monthly on the 31st" gives 30 Apr then 31 May instead of drifting. Setting a repeat on an undated task dates it today; clearing the due date ends the series. Rescheduling one occurrence (Plan, due field) keeps the pattern.
- **Where repeats show.** A picker (Never, Daily, Weekdays, Weekly on <day>, Monthly on the <nth>, Yearly on <date>, Custom: every n units, weekday toggles) in the task panel and the ⋯ sheet; quick add tokens `*daily`, `*weekdays`, `*weekly`, `*monthly`, `*yearly`, `*<n>d|w|m|y`; a small ↻ after the due date on rows and on the Frog card. The Agenda previews future occurrences as quiet dashed rows (↻, title, list, "Weekly"), with no checkbox and not counted, so they read as "coming up" without competing with real tasks; tapping one opens the live task.

- **A repeat always has a due date, enforced in `patchTask`.** The rule used to live in a few client actions, so evening planning's Drop (which clears the due date) left a repeating task with no date, and the Agenda silently stopped previewing it. Now any edit that leaves a repeating task undated ends the series; changing the date keeps the anchor (rescheduling one occurrence keeps the pattern).
- **Task commands are pure; undo reads the store again.** Each edit in `shared/commands.ts` returns `{ edit, undo }` instead of writing state, so the write rules and every undo can be tested without React, Zustand or IndexedDB. Undo is a function of the snapshot when it's pressed (not a stored inverse), because other edits or a sync may have landed in between.
- **Commands live in `shared`, not the client.** They're domain rules like the rest of `shared`, and the server's jobs already need some of them (the Drop auto-archive now clears Days with the same `daysWithout`).
- **Sync engine with adapters.** The outbox/ack/409 protocol takes its transport and storage as arguments. Two adapters exist (HTTP + IndexedDB in the app, the real `StoreManager` + no-op storage in tests), which is what justifies the seam.
- **Agenda previews use the quadrant on their date.** A preview's colour is `quadrantOf` the task as if it were due that day, so it matches what the task will show when it arrives (it used to be worked out from flags alone and could never show Delegate).

- **Intuitiveness pass, same look (12 Oct).** The client chose to fix structure and wording first and keep the visual identity; the worst offenders went first (My Day, rows, Matrix). Lists, the task panel, planning and navigation are the second pass.
- **No quadrant colour edge on rows.** A 3px colour on the left meant a quadrant but nothing said so. Colour now only appears next to a quadrant's name (Matrix, Priority sort), and each quadrant carries a one-line meaning.
- **Row details in words.** "Due tomorrow", "Next: Pull stats (0 of 2)", "Overdue since 9 Oct" replace "Tomorrow" and "0/2". Items are separated by space, not a dot, and wrap to a second line before being cut off.
- **No dimming after the Frog.** Greyed rows read as disabled. The Frog card's size already says "this first".
- **"Needs a decision" replaces two collapsed toggles.** Overdue and leftover tasks are shown (first 3 of each, then "Show all") instead of hidden behind toggles that looked like plain text. The old styles for that section lived in `screens.css`, which was never imported; it is now.

- **Own domain instead of sslip.io.** Frog moved to `frog.abzurd.com.ng`: an address on a domain the client controls, instead of a hostname that depends on the third-party sslip.io resolver. The old address keeps serving Frog for a while because an installed PWA is tied to its origin: its local data and service worker live there, so each device should sync, then reinstall from the new address before the old one becomes a redirect.

- **Google Sheet sync runs on the server.** Frog has a server, so the Apps Script URL and secret stay in `/srv/frog/.env` and never reach the browser; no CORS workaround is needed. It hooks `StoreManager.stamp()` (via `onChange`), so every path that changes a task (any device's sync, the nightly jobs, an import) is covered without touching sync logic. A persisted queue plus backoff means a Google outage only delays the sheet.
- **The secret travels in the POST body**, not a header: Apps Script `doPost` can't read request headers. It is compared in constant time against Script Property `FROG_SECRET`, never in the code.
- **Sheet columns are Frog's facts, not new concepts.** `tags` is the list name (Frog has one list per task, no tags); `quadrant` and `in_my_day` are computed when sent. Old completions moved to the yearly archive stay `done`, not `deleted`, so the sheet keeps the history. Titles that start with `= + - @` are stored as text so a task can't become a formula.

- **Focus lists reuse `order`.** Display order is computed, not stored: focus lists first by `order`, then the rest by `order`, so every list picker, the sidebar and the sheet agree without a second ordering field. Reordering focus lists renumbers `order` and rewrites only lists whose number changed.
- **A period has a start.** "Done this period" needs one: turning focus on sets `periodStart` to today (editable), and completions count on their logical day between start and end. Days left is plain calendar days to `periodEnd`; after it, the banner and strip say "Ended n days ago" in red rather than hiding the goal.
- **The banner follows the goal, not the flag.** Any list with a goal shows it; `focus` only decides placement (first in lists, on My Day). The My Day strip is one line per focus list and links to the list, so it never competes with the day's tasks.
- **Dialogs render on `<body>`.** The sticky screen header has its own stacking context, which trapped dialogs opened from it (List settings, Delete list) under the phone's tab bar and + button. `Modal` now uses a portal.

- **Today means dated today.** The hand-picked My Day list is gone from daily use: Today shows what's due today or overdue, grouped by time of day; "Pull in" dates an undated task today in one tap. Old Day records stay (history, the sheet's in_my_day).
- **The timer lives in Settings.** It's one small object that must sync across devices (so any device opens on Now, and the server can nudge later). Settings already syncs last-writer-wins, so no new entity kind or sync plumbing was needed; a conflict between a settings edit and a timer change on two devices within seconds is the accepted risk for one user.
- **Stars cleared once; auto-archive needs `dropped`.** Every task was important by default, so a star carried no signal. Unstarred is now normal, so the old "anything in Drop for 14 days" rule would have archived ordinary tasks; only tasks explicitly dropped (Plan's Matrix, evening "Drop") are archived.
- **Unfiled tasks keep a placeholder list.** Every task needs a `listId`; a triage task keeps the default list as a placeholder with `triage: true`, hidden from list views and counts, shown as "Triage" in the sheet, until filed.
- **Sign-in no longer navigates.** Navigating to `/` after sign-in raced the new home redirect and left a blank screen; the app now shows whatever address you were on (`/login` still goes home).

- **Notifications are decided on the server, by a pure function.** `pushesDue` takes the store and the minute and returns what to send; the scheduler only sends and remembers keys. Windows (5 min for a block start, 10 for a due time, 30 for the 08:00 summary) instead of exact minutes, so a restart or a slow tick neither skips nor sends late. The server also switches the mode at a block start, so every device follows even with Frog closed.
- **VAPID keys are made on the server and kept.** `deploy.sh push` generates them there (the private key never travels) and refuses to replace existing keys, which would silently cut off every subscribed device.
- **"Start" from a notification opens `/focus/<task>`,** the same route old links use: it starts the timer and shows Now. iPhone has no notification action buttons, so there the tap opens Now with Start ready.

## Proposed (not built)

(Features that seem missing from the brief. Listed here, not built.)

## Voice (Siri Shortcuts)

- **Inside Frog, not a separate service.** Frog's server is the only writer of the store, so adding a task from anywhere else would have to call Frog anyway. Edits go through `StoreManager.sync` like a device, so nothing special is needed for devices, Sheet sync or merge. Same host (frog.abzurd.com.ng), so no new DNS or certificate.
- **Own token, not the password or a cookie.** Shortcuts can't do the cookie login well, and a token in a Shortcut must be revocable without changing the password: `deploy.sh voice` rotates it. The session cookie is deliberately not accepted on `/api/voice`.
- **No AI in the fast path.** Siri Shortcuts time out and the quick-add parser already understands dates, times and lists, so dictation is normalised ("3 PM" → `3pm`) and parsed. Unlisted tasks go to triage, the same rule as "All lists".
- **A list by voice only at the end** ("… in Siren", optionally before the date), so a list name inside a title ("Ask Siren team…") stays in the title.
- **Pick on the watch, or say the name.** Choose from List is reliable on a watch, and ids avoid guessing; matching by name exists for hands-free use, asks "Which one?" on a tie, and never deletes.
- **Voice words before AI.** A word list fixes the misheard names that matter (Acecore, ABZUURD) for free, instantly and predictably; AI clean-up (Claude Haiku) is revisited after a week of real use. The list lives in synced Settings so it's edited in the app, not on the server, and applies only to voice: typed capture is already what you meant.
