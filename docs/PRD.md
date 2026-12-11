# Frog: Product Requirements

|                    |                                                                                                                         |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------- |
| **Owner**          | Jude Emerue                                                                                                             |
| **Status**         | Live (single user), in active development                                                                               |
| **Live at**        | `https://frog.abzurd.com.ng` (installable PWA; the old `frog.45-77-62-61.sslip.io` address still works during the move) |
| **Last updated**   | 3 Oct 2026                                                                                                              |
| **Companion docs** | [ARCHITECTURE.md](ARCHITECTURE.md) (how it's built) · [../DECISIONS.md](../DECISIONS.md) (individual calls and why)     |

> **Keeping this current.** Update this file in the same commit as any change to what Frog does: move a feature's status, add or change a requirement, and add a line to the [Changelog](#11-changelog). Statuses: **Live** (deployed), **Built** (merged, not deployed), **Planned**, **Idea**.

---

## 1. Summary

Frog is a personal execution system: a to-do app built around doing the right few things each day, not just listing everything. You capture tasks fast, Frog sorts them into an Eisenhower matrix (Do, Schedule, Delegate, Drop), you plan the day (ideally the night before), you "eat the Frog" (do the one important task first), focus on it with a timer, and finish.

It runs as an installable web app on phone and laptop, works offline, and syncs through a small server on a personal VPS.

## 2. Problem

- To-do lists grow without limit, and every day starts with the whole pile, not a plan.
- Most apps treat every task as equal; urgent work crowds out important work.
- Work tasks (Heirs: service delivery, cirvit, audits) and side projects (Siren, ABZUURD) and personal items compete in one head.
- Microsoft To Do was used before. It captures well but doesn't help decide what matters today, and recurring work (monthly reports) has to be remembered.

## 3. User

One user (Jude), on an Android or iPhone phone and a laptop.

- Works in service delivery at Heirs Technologies; juggles tickets, follow-ups with people, reports and reviews.
- Runs side projects (Siren, ABZUURD) plus personal and travel items.
- Captures on the phone throughout the day; plans and reviews on the laptop or phone.
- Timezone Africa/Lagos. Often works past midnight, so "today" lasts until 04:00.

No other users, no sharing, no teams. This is a deliberate constraint (see Non-goals).

## 4. Principles

1. **Capture in seconds.** One input, natural tokens (`@list ^fri !u +`), lands where you are.
2. **Frog decides priority from facts, not vibes.** Importance is yours; urgency comes from the due date.
3. **Today is a choice.** My Day is a short list you commit to, not everything due.
4. **One Frog first.** The single most important task gets the top of the screen and the focus.
5. **Never lose work.** Offline-first, every edit saved on the device, undo on destructive actions, backups on the server.
6. **Calm interface.** Few colours (green only for Frog and Start), quiet secondary information, nothing stretching endlessly.

## 5. Goals and non-goals

**Goals**

- Replace Microsoft To Do as the daily driver.
- Make the daily plan take about a minute.
- Keep recurring work from being forgotten.
- Work fully offline on the phone and sync when back online.

**Non-goals (for now)**

- Multiple users, shared lists, assignment to others (Delegate tracks who you're waiting on, nothing more).
- Email, calendar or Outlook integration.
- Calendar-style time blocking. (Tasks can have an optional time of day from Phase 1, for Today's morning/afternoon/evening groups and reminders.)
- Native mobile apps (the PWA covers install, offline and home-screen launch).

## 6. Core concepts

| Concept         | Meaning                                                                                                                                                                                                                                                 |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Task**        | Title, list, importance, optional due date, steps, notes, optional repeat.                                                                                                                                                                              |
| **List**        | A project or area (Heirs, Siren, ABZUURD, Personal, travel…). Every task is in exactly one list.                                                                                                                                                        |
| **Quadrant**    | Derived, never stored. _Important_ is set by you; _urgent_ = flagged urgent or due within the urgency window (default 2 days, overdue included). Important + urgent = **Do**, important = **Schedule**, urgent only = **Delegate**, neither = **Drop**. |
| **My Day**      | The tasks you chose for a given day (Frog + others). Starts empty each day.                                                                                                                                                                             |
| **Frog**        | The one important task to do first today. Shown as a card at the top of My Day.                                                                                                                                                                         |
| **Logical day** | A day runs from 04:00 to 04:00 (setting), so 00:30 still belongs to the previous day.                                                                                                                                                                   |
| **Agenda**      | A calendar view (day or week) of what falls on each date, filled in automatically.                                                                                                                                                                      |
| **Repeat**      | A rule (daily, weekdays, weekly, monthly, yearly, custom) that brings a task back after it's completed.                                                                                                                                                 |

## 7. Features

### 7.1 Capture

| Requirement                                                                                                                                                          | Status |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| Quick add on every main screen (inline on desktop, **+** button and bottom sheet on phone)                                                                           | Live   |
| Tokens: `@list` (existing or new list), `^date` (today, tom, weekday, `12oct`, `12/10`, ISO), `!u` urgent, `!n` not important, `+` add to My Day, `>Name` waiting on | Live   |
| Tokens show as removable chips while typing                                                                                                                          | Live   |
| Defaults follow the screen: inside a list → that list; My Day → added to My Day; Agenda day → due that day; otherwise the default list (Settings)                    | Live   |
| Visible list picker and My Day toggle under the input                                                                                                                | Live   |
| Phone: **Add** button adds and closes; keyboard Enter/Done adds and stays open; works while the keyboard is composing a word                                         | Live   |
| Repeat tokens: `*daily`, `*weekdays`, `*weekly`, `*monthly`, `*yearly`, `*2w` (every n d/w/m/y)                                                                      | Live   |

### 7.2 Prioritise (Matrix)

| Requirement                                                                                                        | Status |
| ------------------------------------------------------------------------------------------------------------------ | ------ |
| Matrix: 2×2 on desktop with drag between cells; overview + per-quadrant view on phone                              | Live   |
| Each quadrant says what it means ("Important and urgent"…); the phone overview lists each quadrant's top 3 tasks   | Live   |
| Move to quadrant from any task; moving to Schedule/Drop while the due date keeps it urgent asks to change the date | Live   |
| Delegate captures "Waiting on" and a follow-up date                                                                | Live   |
| Tasks left in Drop are archived automatically after 14 days (setting)                                              | Live   |
| Ordering by a deterministic score (quadrant, due, carried over, times postponed, has a next step)                  | Live   |

### 7.3 Plan

| Requirement                                                                                                                                                                             | Status                    |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------- |
| Evening banner from plan time (default 20:00): **Plan tomorrow** in three steps (review today's leftovers: tomorrow / pick a date / drop; choose tasks with suggestions; pick the Frog) | Live                      |
| **Plan today** for a day that wasn't planned                                                                                                                                            | Live                      |
| A Frog that keeps slipping (postponed twice, no steps) gets a prompt to slice it into steps                                                                                             | Live                      |
| My Day: Frog card, planned tasks at full strength, "full day" hint past Frog + 4; **Plan tomorrow** (or **Plan today**) button in the header                                            | Live                      |
| My Day: "Needs a decision" block (due today or overdue; left over from the last 14 days), first 3 of each shown, Add / Add all; "Completed"                                             | Live                      |
| Task rows: title, then one line of details in words (due, next step with progress or who it's waiting on, list, repeat); no colour edge                                                 | Live                      |
| My Day empty state that surfaces leftovers prominently ("Bring them into today")                                                                                                        | Idea (see Open questions) |

### 7.4 Do

| Requirement                                                                                                                     | Status |
| ------------------------------------------------------------------------------------------------------------------------------- | ------ |
| Focus mode: timer presets (5/25/50), pause/resume, end, wall-clock accurate, screen wake lock, chime, steps and notes alongside | Live   |
| Focus sessions logged; a running session survives reload                                                                        | Live   |
| Steps with "Slice it", next step shown on the row, complete-with-open-steps confirmation                                        | Live   |
| Complete from row, swipe right, Frog card or keyboard (X), with undo                                                            | Live   |

### 7.5 Organise

| Requirement                                                                                            | Status |
| ------------------------------------------------------------------------------------------------------ | ------ |
| Lists: create, rename, delete (moving tasks to another list)                                           | Live   |
| Row **⋯** sheet: edit, My Day, quadrant, due date, move to list, delete (undo), repeat                 | Live   |
| Task panel: title, due, repeat, quadrant, list, waiting on / follow-up, steps, notes (links clickable) | Live   |
| List sort: Recently updated (default), Priority, Due date, Name; remembered per device                 | Live   |
| Search across all tasks                                                                                | Live   |
| Completed and Archived views                                                                           | Live   |
| Open counts in the sidebar                                                                             | Live   |
| List groups / folders                                                                                  | Idea   |
| Search in the desktop sidebar                                                                          | Idea   |

### 7.6 See ahead (Agenda)

| Requirement                                                                                                           | Status |
| --------------------------------------------------------------------------------------------------------------------- | ------ |
| Day and Week views (weeks start Monday), prev/next/today, range in the URL                                            | Live   |
| Each day: tasks due, tasks planned into that day's My Day, Delegate follow-ups; overdue on top while today is in view | Live   |
| Busy days in the week scroll inside a capped box                                                                      | Live   |
| Future occurrences of repeating tasks shown as quiet previews (no checkbox, not counted; tap opens the task)          | Live   |
| A preview's colour is the quadrant the task will be in on that day                                                    | Live   |
| Mark which Agenda rows are already in My Day; add to My Day from the Agenda                                           | Idea   |

### 7.7 Repeat

| Requirement                                                                                                                                                        | Status |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| Set a repeat: Never, Daily, Weekdays, Weekly on <day>, Monthly on the <nth>, Yearly on <date>, Custom (every n days/weeks/months/years; weekday toggles)           | Live   |
| Completing a repeating task creates the next one (same title, list, flags, notes, steps unticked) and says when ("Next on Thu 1 Oct"); undo restores one open task | Live   |
| Missed occurrences are skipped; monthly dates don't drift after short months                                                                                       | Live   |
| ↻ mark after the due date on rows and the Frog card                                                                                                                | Live   |
| Rescheduling one occurrence keeps the pattern; clearing the due date ends the series                                                                               | Live   |
| Evening planning's **Drop** (which clears the due date) also ends the series                                                                                       | Live   |

### 7.8 Sync, offline and install

| Requirement                                                                                     | Status |
| ----------------------------------------------------------------------------------------------- | ------ |
| Works offline; every change saved on the device first, synced within about a second when online | Live   |
| Edits on two devices merge without losing either (per field, notes and steps separately)        | Live   |
| Installable (manifest, icons, iOS tip); update notice when a new version is ready               | Live   |
| Single password sign-in; stays signed in for months; sign out warns about unsynced changes      | Live   |

### 7.9 Settings and data

| Requirement                                                                                                                                            | Status |
| ------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| Plan time, day start hour, timezone, timer presets, urgency window, Drop auto-archive days, default list, wake lock, sounds, theme (system/light/dark) | Live   |
| Export the whole store as JSON; import replaces it (backed up first)                                                                                   | Live   |
| Server backups: hourly (48 kept), daily (30 kept), before import or migration; completed tasks older than 90 days move to a yearly archive file        | Live   |

### 7.10 Google Sheet sync

One-way copy of every task to a Google Sheet, so a dashboard there stays current. Live since `b437fa5`, switched off on the server until `deploy/deploy.sh sheet` is run. Setup and test plan: [deploy/google-sheet/README.md](../deploy/google-sheet/README.md).

| Requirement                                                                                                                                                                                         | Status |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| Every task create, edit, list change, complete and delete (from any device, including edits made offline and synced later) reaches the sheet within about 10 seconds of the server hearing about it | Live   |
| "Tasks" sheet, one row per task, upserted by `task_id`: title, tags (= list name), status, due, created/completed/updated, deleted (rows are never removed), quadrant, important, in_my_day         | Live   |
| Tasks completed over 90 days ago (moved to the yearly archive) stay in the sheet as completed, not deleted                                                                                          | Live   |
| Sent from the server; the Apps Script URL and shared secret live only in the server's `.env`, never in the browser or the repo                                                                      | Live   |
| Failed sends stay queued (survives restarts) and retry with backoff; Frog is never slowed down                                                                                                      | Live   |
| Settings → Google Sheet: status (up to date / waiting / last error) and **Sync all to Sheet**                                                                                                       | Live   |
| Dashboard (formulas only): open tasks per list, completed this week, overdue (count and list), in My Day, the Acecore list's tasks                                                                  | Live   |
| "Lists" sheet and a per-focus-list dashboard row (see 7.11)                                                                                                                                         | Live   |

### 7.11 Focus lists with goals

Lists you're pushing on right now: each can carry a goal, a why and a period, and they sit first everywhere.

| Requirement                                                                                                                                                                                                               | Status |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| Each list can have a goal (one line, 120 characters), a why (one line, 160), a period start, a period end and a focus flag                                                                                                | Live   |
| Turning focus on starts the period today; the start can be changed. "Done this period" counts completions from the start to the end (inclusive)                                                                           | Live   |
| Focus lists show first (sidebar, Lists, every list picker) in an order you choose by dragging on the Lists screen; other lists sit below under "Other lists", collapsed (remembered per device)                           | Live   |
| Any list with a goal shows a small banner above its tasks: goal, why, "25 days left · ends Wed 30 Dec" / "Ends today" / "Ended 2 days ago" (red once ended)                                                               | Live   |
| My Day shows a compact strip, one line per focus list: name, goal, time left; tapping a line opens the list                                                                                                               | Live   |
| Set and edit these in the list's ⋯ → List settings                                                                                                                                                                        | Live   |
| "Lists" sheet: list_id, name, focus, goal, why, period_end, open_tasks, done_this_period, deleted, order; Dashboard "Focus lists" block, one row per focus list (goal, days left, open, done this period) in Frog's order | Live   |

### 7.12 Daily redesign: Now, Today, capture bar, modes (Phase 1)

Approved 6 Dec 2026. Problem: three daily views (My Day, Agenda, Matrix) overlapped; tasks were added to My Day, landed in the default list (46 of 58 open tasks in Personal) or waited in "Needs a decision" until forgotten. Rule: capturing or updating a task takes under 10 seconds, never more than 30.

| Requirement                                                                                                                                                                                                                                                                        | Status |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| Two main screens, **Now** and **Today**, plus an always-visible **capture bar**; Plan (weekly review, Matrix, week view, evening plan), Lists and Settings move to a menu                                                                                                          | Live   |
| The app opens on Now when a timer is running (on any device), otherwise Today                                                                                                                                                                                                      | Live   |
| **Now:** the current task big, a count-up timer, Pause and Done, "Next up" below; Done logs the time and offers the next task with Start                                                                                                                                           | Live   |
| **Today** = dated today: overdue, anytime today, then morning / afternoon / evening (tasks with a time). Filtered by mode. A prominent **Pull in** section (recently added and starred undated tasks of the mode's list, one tap to date them today)                               | Live   |
| **Capture bar:** type and send. `#list` picks a list; `today`, `tomorrow`, `fri`, `12oct`, `3pm`, `15:30` set the date and time; `~30m` an estimate; `*` stars. Words are shown as chips and tapping a chip keeps it as title text. Old tokens (`@list`, `^date`, `!u`) still work | Live   |
| **Modes:** one per focus list, plus All lists. The mode filters Today, shows the list's goal banner and is the default list for new tasks; synced across devices                                                                                                                   | Live   |
| Optional **mode schedule** per list (days and a time block); the mode switches when a block starts; a manual switch holds until the next block                                                                                                                                     | Live   |
| **No undecided bucket.** New tasks go to the current mode's list. In All lists without `#list`, a task goes to **triage**, not Personal                                                                                                                                            | Live   |
| **Triage** once a day at 21:00: unfiled tasks with one-tap list buttons. Any list can be triaged on demand (first run: the Personal backlog)                                                                                                                                       | Live   |
| **Star** (important) on every task replaces daily Matrix use. All stars are cleared once (store backed up first); auto-archive only touches tasks explicitly dropped in Plan, never ordinary unstarred tasks                                                                       | Live   |
| **One timer** at a time, synced through the server; time spent per task = its logged sessions; optional estimate                                                                                                                                                                   | Live   |
| Sheet: `time_spent_minutes`, `estimate_minutes`, `due_time` columns; Dashboard time spent per list                                                                                                                                                                                 | Live   |

### 7.13 Notifications (Phase 2, straight after Phase 1 ships)

| Requirement                                                                                                                                                               | Status |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| Web push to the installed app (iPhone: iOS 16.4+, added to the Home Screen, permission asked from a tap in the app; no action buttons on iPhone)                          | Live   |
| Block start ("Acecore time — start _top task_?", Start), idle nudge (in a block, no timer for 10 min), due at time / 08:00 summary with overdue, timer at 2× its estimate | Live   |
| Quiet hours 22:30–07:00; each type can be switched off in Settings                                                                                                        | Live   |
| Settings → Notifications: turn on per device (from a tap), Send a test, Turn off; the server switches the mode at a block start even with the app closed                  | Live   |

### 7.14 Voice from the watch (Siri Shortcuts)

Add and update tasks from the Apple Watch (or iPhone) by voice: watch → Siri Shortcut → HTTPS → Frog. No AI; Frog's own quick-add parser. Guide: [deploy/VOICE.md](../deploy/VOICE.md).

| Requirement                                                                                                                                                                                                                                           | Status |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| Add by dictation: "Call mum tomorrow at 3 PM" → "Call mum", tomorrow 15:00. Lands in **triage** unless it ends with "in _list_" ("… in Siren on Friday"). Answers in milliseconds                                                                     | Live   |
| Update by picking from today / starred / triage / recent on the watch, or by saying the task's name: done, reopen, star, unstar, today, tomorrow, another date, rename, move to a list, start the timer                                               | Live   |
| Every answer is one short sentence Siri can speak ("Added “Call mum” to triage, tomorrow at 3pm."); ambiguous names answer "Which one? …"                                                                                                             | Live   |
| **Voice words** in Settings → Voice: fixes for words Siri mishears ("ace core" → "Acecore", "abzurd" → "ABZUURD"), whole words in any case, applied to everything said (new tasks, names, renames, list names); add, edit, remove, and try a sentence | Live   |
| Own bearer token (not the password), HTTPS only, wrong tokens locked out after 10 in 15 min, 60 requests a minute, every request and result logged                                                                                                    | Live   |
| Voice agent: spoken instruction → Claude Code on a repo, result as a push                                                                                                                                                                             | Idea   |

## 8. Key flows

**Capture on the phone.** Tap **+** → type "Follow up with Kola ^fri" → tap **Add**. It lands in the list you're viewing (or the default list), due Friday, and shows a toast saying where it went.

**Evening plan (about a minute).** At 20:00 the banner appears → Plan tomorrow → for each leftover: Tomorrow / Pick a date / Drop → pick tasks from suggestions → confirm the Frog → done.

**Morning.** Open My Day → the Frog card is on top → **Start** opens Focus → complete → next task.

**Recurring report.** Create "Monthly service review report", due the 28th, Repeat → Monthly on the 28th. Complete it each month; the next one appears with the steps reset. The Agenda shows next month's as a preview.

## 9. Success measures (personal)

- A plan exists for most working days (days with `planned: true`).
- The Frog is completed on most planned days.
- No recurring report is missed.
- Overdue count trends down; Drop auto-archives instead of rotting.
- Microsoft To Do is no longer opened.

## 10. Open questions and backlog

| #   | Question / item                                                                                                                                         | Notes                                                               |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| 1   | **My Day when nothing is planned.** Prominent "Bring them into today" (keep daily choice) vs automatic carry-over of unfinished My Day tasks (setting). | Recommended: the prominent empty state.                             |
| 2   | **Agenda and My Day overlap for today.** Mark My Day rows in the Agenda, add to My Day from it, or make the Agenda the start screen.                    |                                                                     |
| 3   | **Deploy repeating tasks** and set "Monthly service review report" to monthly on the 28th.                                                              | Deployed 12 Oct 2026; setting the report to monthly is yours to do. |
| 4   | List groups / folders (like To Do's "project tasks").                                                                                                   |                                                                     |
| 5   | Search in the desktop sidebar.                                                                                                                          |                                                                     |
| 6   | Reminders / notifications at a time (push). The schema already reserves `pushSubscriptions`.                                                            | Needs times on tasks, a non-goal for now.                           |
| 7   | Notes from To Do for three imported tasks weren't visible; copy by hand.                                                                                | Data, not product.                                                  |
| 8   | Bring the browser end-to-end scripts into the repo so they run with `npm test`.                                                                         | See ARCHITECTURE §10.                                               |

## 11. Changelog

Newest first. One line per user-visible change; link the commit.

| Date       | Change                                                                                                                                                                                                                                                                                                                                                                                               | Commit                |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------- |
| 2026-12-11 | Voice words: Settings → Voice lists words Siri mishears and how to write them ("ace core" → "Acecore"); every voice request uses them. AI clean-up postponed: revisit Claude Haiku after a week of real use.                                                                                                                                                                                         | `029c108`             |
| 2026-12-11 | Voice from the watch: Siri Shortcuts add tasks by dictation (dates, times, "in _list_") and update them (done, star, today, tomorrow, date, rename, list, start) through `/api/voice` with its own token.                                                                                                                                                                                            | `d91b4da`             |
| 2026-12-06 | Notifications (Phase 2): web push for block start, idle nudge, due (at time and 08:00 summary) and timer overrun; quiet hours; per-type switches; `deploy.sh push`. Setup and iPhone requirements: deploy/NOTIFICATIONS.md.                                                                                                                                                                          | `0258601`             |
| 2026-12-06 | Daily redesign (Phase 1): Now and Today replace My Day, Agenda and Matrix day to day; capture bar (#list, plain dates and times, ~estimate, * star); modes from focus lists with schedules; unfiled tasks go to a 21:00 triage, not Personal; star replaces the Matrix; one shared count-up timer with time spent; Plan hub (week, Matrix, evening plan, triage, review a list). Stars cleared once. | `233ff2c`             |
| 2026-12-06 | Focus lists with goals: list settings (goal, why, period, focus), focus lists first and reorderable, "Other lists" collapsed, goal banner, My Day focus strip, "Lists" sheet and Dashboard block. Dialogs no longer hide under the tab bar on phones.                                                                                                                                                | `d6bb608`             |
| 2026-12-06 | Google Sheet sync: every task change is copied to a Google Sheet with a formula Dashboard; Settings → Sync all to Sheet. Focus lists with goals planned.                                                                                                                                                                                                                                             | `b437fa5`             |
| 2026-10-22 | Frog moved to its own domain, `frog.abzurd.com.ng` (DNS at Whogohost, Let's Encrypt certificate). Reinstall the app from the new address.                                                                                                                                                                                                                                                            | Server only           |
| 2026-10-12 | Clearer My Day, rows and Matrix: "Needs a decision" block, visible Plan button, rows say due dates and step progress in words, quadrants explain themselves. Fixed My Day styles that were never loaded.                                                                                                                                                                                             | `881fb3a`             |
| 2026-10-12 | Drop in evening planning ends a repeat; Agenda previews use the real quadrant colour; Drop auto-archive also clears My Day. Internal restructure (task commands, Day module, sync engine) with tests.                                                                                                                                                                                                | `e040871`             |
| 2026-10-03 | Repeating tasks (picker, tokens, auto next, Agenda previews). PRD and architecture docs.                                                                                                                                                                                                                                                                                                             | `e040871`             |
| 2026-09-30 | Phone **+** sheet: **Add** button adds; keyboard Enter adds even while composing.                                                                                                                                                                                                                                                                                                                    | `98639a6`             |
| 2026-09-29 | List sorting (recently updated first); sticky headers; long sections scroll in capped boxes.                                                                                                                                                                                                                                                                                                         | `8ecadf3`             |
| 2026-09-28 | Quick add follows the screen; row ⋯ actions; Agenda (day/week); list names on rows, sidebar counts, My Day "Completed" and "From earlier days". Open Microsoft To Do tasks imported.                                                                                                                                                                                                                 | `eb92697`             |
| 2026-09-28 | Deployed to the VPS on `frog.45-77-62-61.sslip.io` (HTTPS, installable).                                                                                                                                                                                                                                                                                                                             | `c7994c9`, `08673d2`  |
| 2026-09    | V1 built in milestones M0–M9: data model and sync, My Day, Matrix, Lists, Focus, evening planning, settings and PWA, deployment.                                                                                                                                                                                                                                                                     | `e31e40d` and earlier |
