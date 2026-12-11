# Frog: Architecture

|                    |                                                                                                                                                         |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Last updated**   | 12 Oct 2026                                                                                                                                             |
| **Code**           | `github.com/emerue/Productivity-app` (`main`)                                                                                                           |
| **Companion docs** | [PRD.md](PRD.md) (what and why) · [../DECISIONS.md](../DECISIONS.md) (individual calls) · [../deploy/DEPLOY.md](../deploy/DEPLOY.md) (step-by-step ops) |

> **Keeping this current.** Update this file in the same commit as any change to the data model, sync, API, storage, deployment or a new module. Small "why" calls go in DECISIONS.md; this file describes how the system fits together _now_. Add a line to the [Changelog](#13-changelog).

---

## 1. Overview

Frog is an **offline-first PWA** with a **small sync server**. The phone or laptop holds a full copy of the data in IndexedDB and works without a network. Every edit is applied locally, queued in an outbox and sent to the server, which merges it into a single JSON file and hands back whatever changed elsewhere.

```mermaid
flowchart LR
  subgraph Device["Phone / laptop (browser or installed PWA)"]
    UI[React screens] --> Actions[data/actions.ts]
    Actions --> Commit["commit(): state + IndexedDB + outbox"]
    Commit --> Store[(Zustand store)]
    Commit --> IDB[(IndexedDB)]
    Sync[sync loop] -->|POST /api/sync| API
    SW[Service worker] -.->|offline app shell| UI
  end
  subgraph VPS["VPS (Ubuntu 24.04)"]
    Nginx[Nginx + Let's Encrypt] --> API[Express 5 on 127.0.0.1:3080]
    API --> Manager[StoreManager: in memory]
    Manager -->|atomic write| JSON[(/srv/frog/data/store.json)]
    Jobs[node-cron jobs] --> Manager
    Jobs --> Backups[(backups/ hourly, daily)]
  end
```

All domain rules (quadrants, dates, merge, quick add, repeats, suggestions) live in **`shared/`** and run identically on the client and the server.

## 2. Repository layout

```
package.json            npm workspaces: shared, server, client; root scripts
shared/src/             pure TypeScript, no I/O
  schema.ts             zod schemas + types (Store, Task, List, Day, Repeat…)
  dates.ts              YYYY-MM-DD arithmetic, logical day, planning window
  quadrant.ts           urgency, quadrant, flags for manual moves, due conflict
  tasks.ts              constructors and edits (complete, postpone, steps, completeRepeating);
                        patchTask keeps "a repeat has a due date" for every edit
  repeat.ts             occurrences, next due, labels, presets
  day.ts                Day module: membership, Frog ∉ myDay, edits, leftovers, todayPlan (My Day view)
  lists.ts              live lists, pickList (where a new task lands), nextListOrder
  commands.ts           task commands: (snapshot, clock, args) → { edit, undo?, outcome }
  suggestions.ts        deterministic score, ranking, Frog suggestion
  quickadd.ts           quick-add grammar
  merge.ts              entity merge rules, clamp future timestamps, applyChanges
  seed.ts               first-boot store (four lists, default settings)
server/src/
  index.ts              boot, signals (flush on SIGTERM)
  app.ts                Express app: /api routes, static client, headers
  auth.ts               signed-cookie session, login rate limit
  config.ts             env → config (dev defaults, prod requirements)
  store/manager.ts      in-memory store, sync, stamping, debounced atomic flush
  store/atomic.ts       tmp + fsync + rename
  store/backups.ts      hourly/daily/pre-import/pre-migration copies + pruning
  store/jobs.ts         cron: backups, tombstone purge, Drop auto-archive, 90-day archive
  migrations/index.ts   sequential schema migrations (none yet; v1)
  scripts/hash-password.ts
client/src/
  main.tsx  App.tsx     bootstrap, routes
  sw.ts                 service worker (Workbox precache + navigation fallback)
  data/                 store.ts (Zustand), db.ts (IndexedDB), syncEngine.ts (protocol), sync.ts (wiring),
                        api.ts, actions.ts (runs commands, toasts), ui.ts
  lib/                  time, sort, agenda, queries, keyboard, hooks, timer, wakeLock, sound, storage…
  components/           Shell, TaskRow, TaskDetail, TaskActions, QuickAdd, RepeatPicker, Modal/Sheet…
  screens/              MyDay, Agenda, Matrix, Lists, ListView, Focus, Plan, Settings, Login
  styles/               tokens.css, base, components, tasks, views, focus, plan, settings
deploy/                 deploy.sh (laptop), remote.sh (server), frog.service, nginx.conf.template
docs/                   PRD.md, ARCHITECTURE.md
DECISIONS.md PLAN.md    decision log, original milestone plan
```

## 3. Stack

| Layer      | Choice                                                                                                           |
| ---------- | ---------------------------------------------------------------------------------------------------------------- |
| Language   | TypeScript (strict) everywhere                                                                                   |
| Client     | React 18, React Router 6, Zustand 5, `idb` (IndexedDB), dnd-kit, date-fns(-tz)                                   |
| PWA        | Vite 7 + `vite-plugin-pwa` (injectManifest), Workbox precaching/routing                                          |
| Styling    | Plain CSS with design tokens; light/dark; no framework                                                           |
| Server     | Node 22, Express 5, helmet, express-rate-limit, cookie-parser, bcrypt, node-cron                                 |
| Validation | zod 3 schemas in `shared` (server validates every sync and import)                                               |
| Storage    | One JSON file (`store.json`) on the server; IndexedDB on each device                                             |
| Tests      | Vitest (shared, server, client projects); browser flows with Playwright (see §10)                                |
| Quality    | ESLint (typescript-eslint, react-hooks), Prettier                                                                |
| Hosting    | Vultr VPS, Ubuntu 24.04, systemd, Nginx 1.24, Let's Encrypt via certbot, `frog.abzurd.com.ng` (DNS at Whogohost) |

## 4. Data model

One **Store** document (`shared/src/schema.ts`, `SCHEMA_VERSION = 2`):

```
Store { schemaVersion, epoch, rev,
        lists: {id → List}, tasks: {id → Task}, days: {date → Day},
        focusSessions: {id → FocusSession}, settings: Settings, pushSubscriptions: [] }
```

| Entity                    | Key fields                                                                                                                                                                                                                                                                                                     |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **List**                  | `id l_…`, `name`, `order`, `updatedAt`, `rev`, tombstone (`deleted`, `deletedAt`, `restore`); optional focus fields `focus`, `goal` (≤120), `why` (≤160), `periodStart`, `periodEnd`. `liveLists()` = display order: focus lists by `order`, then the rest by `order`                                          |
| **Task**                  | `id t_…`, `title`, `listId`, `important`, `urgentFlag`, `due` (date or null), `waitingOn`, `followUp`, `notes` + `notesUpdatedAt`, `subtasks[]` (own `updatedAt`), `status` open/done/archived, `createdAt`, `completedAt`, `updatedAt`, `rev`, `history[]` (append-only, capped at 100), `repeat?`, tombstone |
| **Task (daily redesign)** | optional `dueTime` (HH:mm), `estimateMinutes`, `dropped` (explicitly dropped in Plan: the only tasks auto-archive touches), `triage` (captured in All lists without a list; `listId` is a placeholder until filed, hidden from list views)                                                                     |
| **Repeat**                | `unit` day/week/month/year, `every` 1–365, `weekdays?` (0 = Sun), `anchor` date                                                                                                                                                                                                                                |
| **Day**                   | `date`, `frog` (task id or null), `myDay[]` (other planned ids, never contains the frog), `planned`, `plannedAt`, `updatedAt`, `rev`                                                                                                                                                                           |
| **FocusSession**          | `id f_…`, `taskId`, `start`, `plannedMinutes`, `actualMinutes`, `completed`, append-only                                                                                                                                                                                                                       |
| **Settings**              | plan time, day start hour, timezone, timer presets, urgency window, Drop archive days, default list, wake lock, sounds, theme                                                                                                                                                                                  |

Rules worth knowing:

- **Settings carries the daily state:** `mode` (list id or null = All lists), `modeBlock` (the schedule block that last switched it), `timer` (`{taskId, startedAt, pausedAt, pausedMs, estimateMinutes}`, the one running timer, synced like any setting), `triageTime` (21:00), `triageSeen`, `voiceWords` (`[{from, to}]`, ≤ 200, the voice fixes). Lists may carry `schedule {days, start, end}`. Stopping the timer logs a FocusSession (`plannedMinutes` = estimate or 0); time spent = sum of a task's sessions.
- **Migration v1 → v2** (`server/src/migrations`): clears every star once (all tasks were important by default) and marks deliberate drops (`important` and `urgentFlag` both false) as `dropped`; changed tasks get a new rev so devices sync it. The server backs up `store.json` before migrating.
- **Quadrant is derived, never stored.** `important` + (`urgentFlag` or due within `urgencyWindowDays`).
- **Dates are calendar strings** (`YYYY-MM-DD`) in the user's timezone. "Today" is the **logical date**: before `dayStartHour` (04:00) it is still yesterday.
- **Deletes are tombstones** (`deleted: true`), purged after 30 days. Undo of a delete is a restore (`restore: true`).
- **Ids** are prefixed nanoids (`t_`, `l_`, `s_`, `f_`, `h_`).
- **`epoch`** changes when the store is replaced by an import, so stale devices reload instead of merging old data back.

## 5. Sync

### Client side (`client/src/data/syncEngine.ts`, wired in `sync.ts`)

The engine takes its network (`SyncTransport`: HTTP in the app) and local storage (`SyncPersistence`: IndexedDB) as adapters. `server/test/sync-engine.test.ts` runs two engines against a real in-memory `StoreManager`.

1. Every edit goes through **`commit()`**: update the Zustand store, save the entity to IndexedDB, add `kind:key` to the **outbox** with a sequence number, schedule a sync in 1 s.
2. **`runSync()`** sends `{ sinceRev, epoch, changes }` where changes are the outbox entities, to `POST /api/sync`.
3. The response's changes are merged into local state (`applyChanges`, same merge as the server), saved to IndexedDB, `rev` updated, and outbox entries removed only if they weren't edited again in the meantime.
4. Sync also runs on `online`, when the tab becomes visible, and every 60 s while visible. `sync.settled` marks the first sync of the session (used so deep links wait for data).
5. **401** → "sign in again" banner (local data kept). **409** (epoch changed) → full reload from `/api/store`.

### Server side (`StoreManager.sync`)

1. Reject a stale epoch (409).
2. Clamp timestamps more than 5 minutes in the future.
3. Refuse a change set that would delete the last list.
4. Merge each entity; every entity that changed is **stamped** with `++store.rev`.
5. Return everything with `rev > sinceRev` (everything if the client claims a rev ahead of the server).

### Merge rules (`shared/src/merge.ts`)

Commutative and idempotent, so all devices converge regardless of order:

- Entities: last writer wins on `updatedAt`; ties broken by comparing sorted JSON.
- Tasks merge at three levels: scalar fields by `updatedAt`, `notes` by `notesUpdatedAt`, each step by its own `updatedAt`. History is a union.
- Tombstones beat edits; only a later `restore` brings an entity back.
- Focus sessions are append-only.

## 6. Client

- **Boot** (`boot()`): load IndexedDB snapshot → status `ready` (works offline) → start the sync loop. No local data and no network → `offlineNoData`; 401 → login screen.
- **State:** `useData` (Zustand) holds entities, settings, rev, epoch, outbox, sync state. `useUI` holds ephemeral UI state (toasts, open sheets, selection, confirm dialog).
- **Writes:** every edit is a **task command** in `shared/commands.ts`: a pure function of a store snapshot and a clock that returns the entities to write, an optional `undo` (a function of the snapshot at undo time) and what the UI needs to say (conflict, next due date, full day). `data/actions.ts` runs the command, calls `commit()` and shows the toast. Screens never mutate state directly.
- **Reads:** `shared/day.ts` (`todayPlan`, `isInDay`, `leftovers`) for anything about a Day; `lib/queries.ts` for `useUrgency()` (one source for today + urgency window), `rankByQuadrant`, search, closed and overdue lists.
- **Daily screens:** `/` redirects to `/now` while a timer runs, else `/today`. `Now` (count-up timer, Pause/Done/Stop, Up next), `Today` (overdue / anytime / morning / afternoon / evening, Pull in, triage card from 21:00), `Plan` hub (`/plan`: plan tomorrow/today at `/plan/day`, week, Matrix, triage, review a list at `/triage?list=<id>`). Pure logic in `shared/src/now.ts` (`buildToday`, `nextUp`, timer maths, `activeBlock`/`scheduledMode`, `triageDue`); timer/mode/triage/star edits are commands in `shared/src/commands.ts`. `lib/daily.ts` has the hooks; `useModeSchedule()` (in `Shell`) switches the mode when a block starts, while the app is open. The **capture bar** (`components/QuickAdd.tsx`) is always mounted in `Shell`: defaults = list on screen › mode list › triage. Grammar (`shared/src/quickadd.ts`): `#list`/`@list`, plain `today`/`tomorrow`/weekdays/`12oct`/`3pm`/`15:30` (marked `bare`: tapping the chip keeps the word as text), `~30m`, `*` star. Phone tabs: Now, Today, More (Plan, Lists, Settings).
- **Routing** (`App.tsx`): `/` (redirect), `/now`, `/today`, `/plan`, `/plan/day`, `/triage`, `/agenda`, `/matrix`, `/matrix/:quadrant`, `/lists`, `/lists/:id` (also `completed`, `archived`), `/settings`, `/focus/:taskId` (starts that task, shows Now), `/login`. The task panel is `?task=<id>` on any route.
- **Layout:** `Shell` = sidebar (desktop ≥1024 px) or tab bar (phone), main column, task panel (desktop right panel / phone bottom sheet), quick add, toasts, sheets. Sticky screen tops; long secondary lists in capped `.scroll-box`es. `Modal` renders through a portal on `<body>`: a `.screen-top` is sticky with a z-index, so a dialog rendered inside it would be trapped under the tab bar and + button.
- **Quick add** (`components/QuickAdd.tsx`): a `<form>`; defaults from the route (list, My Day, Agenda date); `parseQuickAdd` tokens override.
- **Agenda** (`lib/agenda.ts`): `buildAgenda(start, count, tasks, days)` → per day: due, planned, follow-ups, and `upcoming` repeat previews.
- **Offline shell** (`sw.ts`): precache built assets, fonts and icons; navigation falls back to `index.html`; `/api` is never cached. A waiting service worker triggers the "update ready" toast.
- **Per-device conveniences** in `localStorage` (`frog.*`): list sort, theme, hints. Never data.

## 7. Server

### API (`server/src/app.ts`, all JSON, `Cache-Control: no-store`)

| Method | Path                      | Auth                                        | Purpose                                                                                                  |
| ------ | ------------------------- | ------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| GET    | `/api/health`             | no                                          | `{ ok, rev, version }` for deploy checks                                                                 |
| POST   | `/api/login`              | no (rate-limited: 5 failures / 15 min / IP) | password → signed session cookie                                                                         |
| POST   | `/api/logout`             | no                                          | clear cookie                                                                                             |
| GET    | `/api/session`            | yes                                         | check session                                                                                            |
| GET    | `/api/store`              | yes                                         | full store (first load, epoch change)                                                                    |
| POST   | `/api/sync`               | yes                                         | push changes, get changes since rev                                                                      |
| GET    | `/api/export`             | yes                                         | download the store as JSON                                                                               |
| POST   | `/api/import`             | yes                                         | replace the store (validated, migrated, backed up first, new epoch)                                      |
| GET    | `/api/sheet`              | yes                                         | Google Sheet sync status (`enabled`, `pending`, `lastSuccessAt`, `lastError`, …)                         |
| POST   | `/api/sheet/resync`       | yes                                         | queue every task for the sheet (409 when sync is off)                                                    |
| GET    | `/api/voice/tasks`        | bearer `VOICE_TOKEN`                        | open tasks for a watch picker (`?view=today\|starred\|triage\|recent`)                                   |
| POST   | `/api/voice/tasks`        | bearer `VOICE_TOKEN`                        | add a task from dictation (`{ title }`)                                                                  |
| POST   | `/api/voice/tasks/update` | bearer `VOICE_TOKEN`                        | `{ id or task, action, value? }`: done, reopen, star, unstar, today, tomorrow, date, rename, list, start |

Everything else serves the built client: hashed `assets/` immutable for a year; `index.html`, `sw.js` and the manifest never cached.

### Persistence

- The store lives in memory; each change marks it dirty and a **debounced flush** (500 ms) writes it **atomically** (tmp file, fsync, rename) on a single promise chain. SIGTERM flushes before exit.
- Boot: remove a leftover `.tmp`, run migrations (backing up first), validate with zod, refuse to start on an invalid store.

### Jobs (`store/jobs.ts`, in the store's timezone)

| When              | Job                                                                                                                                         |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| Every hour        | Backup → `backups/hourly/` (keep 48)                                                                                                        |
| 03:00             | Backup → `backups/daily/` (keep 30)                                                                                                         |
| 03:10 and at boot | Purge tombstones older than 30 days; archive tasks left in Drop for 14 days; move completed tasks older than 90 days to `archive/YYYY.json` |

### Google Sheet sync (`server/src/sheet/`)

One-way export of tasks and lists to a Google Sheet through an Apps Script web app ([deploy/google-sheet](../deploy/google-sheet/README.md)). Off unless `SHEET_URL` and `SHEET_SECRET` are both in `/srv/frog/.env` (config refuses only one of them).

- **Hook:** `StoreManager.onChange(listener)` is called from `stamp()` for every entity a sync, job or import changes (`all` after an import). `SheetSync` queues task ids: a task change queues it; a list change queues the list's tasks (tags = list name); a change to today's Day queues open tasks (in_my_day); a new logical day (checked every 10 min) queues yesterday's My Day and open tasks.
- **Queue:** id → edit counter in memory, saved atomically to `data/sheet-queue.json` on every change, reloaded at boot, so nothing is lost on restart. An id edited while its send is in flight stays queued.
- **Send:** 5 s after the last change, up to 200 rows per POST, `{ secret, kind: "tasks", rows }` as JSON; the secret is in the body because Apps Script can't read request headers. Google answers POST with a 302 to a GET URL, which `fetch` follows. Success = JSON `{ ok: true }`; an HTML answer means the web app isn't public. On failure: retry after 30 s, doubling to a 30 min cap. Never on the sync request path.
- **Lists:** queue keys are `tasks:<id>` / `lists:<id>` (queue file v2; v1 task-only files still load). Any task change also queues every list (counts; a moved task changes two lists), any list change queues its tasks (tags) and every list (display order). `listRow(list, store)`: `order` = 1-based place in `liveLists()`, blank when deleted; `open_tasks` and `done_this_period` from shared `listProgress()` (completions on their logical day between `periodStart` and `periodEnd`; archived completions count; blank without a start).
- **Rows** (`rows.ts`): `taskRow(task, store, now)`; quadrant and in_my_day are computed at send time. A tombstone made by the 90-day archive job (deleted ≥ 90 days after completion) is sent as `done`, `deleted: false`. Purged tasks are skipped.
- **Apps Script** (`deploy/google-sheet/Code.gs`): checks the secret against Script Property `FROG_SECRET` (constant-time), takes a script lock, upserts by `task_id` in one `setValues`, never removes rows, writes dates as date cells and escapes text starting with `= + - @`. `setupDashboard()` writes the formula-only Dashboard.
- **Turn on/off:** `deploy/deploy.sh sheet <url>` / `sheet-off` edit `.env` and restart.

### Push notifications (`server/src/push/`)

Off unless `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` and `VAPID_SUBJECT` are all in `.env` (`deploy.sh push` generates them on the server). Guide: [deploy/NOTIFICATIONS.md](../deploy/NOTIFICATIONS.md).

- **Rules** (`rules.ts`): `pushesDue(store, now, state)` is pure: block start (first 5 min of `activeBlock`), idle nudge (in a block, no running timer and no timer change for 10 min; key per half hour), due (within 10 min of `dueTime`; 08:00 summary of due + overdue), overrun (running timer ≥ 2× estimate). Quiet hours (`settings.quietStart/End`, default 22:30–07:00) suppress all; `settings.notify` switches types off. Each push has a key, sent once.
- **Service** (`service.ts`): every minute: switch the mode when a block starts (`scheduledMode`, stamped like any settings change, so every device follows), then send what's due to every `store.pushSubscriptions` entry with `web-push` (TTL 15 min, urgency high). 404/410 removes the subscription. Sent keys and the last timer change live in `data/push-state.json` (3 days), so restarts don't repeat.
- **API:** `GET /api/push` (enabled, public key, devices), `POST /api/push/subscribe` (a PushSubscription + device name), `/unsubscribe`, `/test`. Subscriptions are server-only.
- **Client:** the service worker shows the payload (`title`, `body`, `tag`, `url`, `startUrl`) with a **Start** action when `startUrl` is set (`/focus/<task>` starts it); taps open `url`. `NotificationSettings` subscribes from a tap (iOS requirement) with the VAPID public key.

### Voice (`server/src/voice/`)

Siri Shortcuts on the watch or phone. Off (503) unless `VOICE_TOKEN` (32+ chars) is in `.env`; `deploy.sh voice` makes a new one on the server and prints it once (running it again rotates it). Guide and Shortcut steps: [deploy/VOICE.md](../deploy/VOICE.md).

- **Logic** (`logic.ts`, pure): `normaliseSpoken` turns dictation into quick-add input ("3 PM" → `3pm`, drops "at/on/next" before a date or time, a trailing "in _list_" before the date files the task). `addTask` runs `parseQuickAdd` + `createFromQuickAdd` with `triage: true`, so an unlisted task waits for triage as in "All lists". `findTask` matches what was said: exact > prefix > all words; a tie goes to the one due by today, else 409 with up to five choices. `applyAction` maps each action to an existing command (`complete`, `reopen`, `toggleStar`, `update`, `startTimer`). `viewTasks` labels tasks uniquely for Shortcuts' Choose from List (`items`: label → id, `titles`).
- **Routes** (`routes.ts`): mounted before the cookie check; bearer token compared on SHA-256 digests with `timingSafeEqual`. Edits are committed through `StoreManager.sync` like a device's, so revs, merge rules, Sheet sync and every device's next sync see them. Every response has `say`, one sentence for Siri. Before anything else, every spoken string (`title`, `task`, `value`) goes through `applyVoiceWords(text, settings.voiceWords)` (`shared/src/voicewords.ts`): one regex pass, longest phrase first, whole words, any case, spaces also match hyphens; `cleanVoiceWords` trims and dedupes on save. Edited in Settings → Voice (`client/src/components/VoiceWords.tsx`, with a try-a-sentence preview using the same function).
- **Limits and logs:** 401s count toward 10 per 15 min per IP (then 429), 60 requests a minute overall. One `voice {...}` JSON line per request in the journal: method, path, IP, status, ms, what was said, action, result. Never the token.

### Auth and security

- Single password (bcrypt hash in env). Stateless signed cookie with an expiry, renewed when under 60 days remain; rotating `SESSION_SECRET` signs out every device.
- helmet headers + a strict CSP (Nginx adds HSTS and its own headers).
- Production refuses to start without `PASSWORD_HASH` and a 32+ character `SESSION_SECRET`.

## 8. Domain logic (in `shared/`)

- **Urgency / quadrant** (`quadrant.ts`): urgent = `urgentFlag` or due ≤ today + window (overdue included). Manual moves set flags; moving to Schedule/Drop while the date keeps it urgent raises a due conflict.
- **Score** (`suggestions.ts`, never shown): Do 40, Schedule 25; +15 Delegate follow-up due; +20 due on the target day, +25 overdue; +10 carried forward; +3 per postponement (max 12); +5 has a next step. Ties: earlier due, then older. Used for ordering, planning suggestions and the suggested Frog.
- **Quick add** (`quickadd.ts`): tokens anywhere, last one wins: `@list`, `^date`, `!u`, `!n`, `!i`, `+`, `>Name`, `*repeat`.
- **Repeats** (`repeat.ts`): occurrences counted from `anchor` (monthly/yearly clamp to month end without drifting). `completeRepeating` marks the task done (`repeat: null`) and creates the next one due at `nextDue` (first occurrence after the old due date that isn't in the past). The Agenda previews `isOccurrence` dates after the live task's due date.

## 9. Deployment and operations

Built and tested on the laptop; the VPS only receives the finished app. Full steps: [deploy/DEPLOY.md](../deploy/DEPLOY.md).

| Command (laptop, repo root)                                               | Does                                                                                                                                 |
| ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `deploy/deploy.sh`                                                        | build, typecheck, test, package (~400 KB), upload, install runtime deps, switch release, health check, automatic rollback on failure |
| `deploy/deploy.sh status` / `rollback` / `password` / `tunnel` / `backup` | service state · previous release · set password (hashed locally) · use over SSH · copy daily backups to the laptop                   |
| `deploy/deploy.sh https <domain> [email]`                                 | certificate + Nginx site                                                                                                             |

Server layout:

```
/srv/frog/.env                 PORT, DATA_DIR, TZ, SESSION_SECRET, PASSWORD_HASH (root, 600)
/srv/frog/app -> releases/<utc-stamp>-<commit>   (last 5 kept)
/srv/frog/data/store.json      the data (frog user, 700 dir)
/srv/frog/data/backups/        hourly/, daily/, pre-import, pre-migration copies
/srv/frog/data/sheet-queue.json  tasks waiting to go to the Google Sheet (only when sheet sync is on)
/srv/frog/data/push-state.json   notifications already sent (only when push is on)
/srv/frog/data/archive/        YYYY.json (completed > 90 days)
```

- **Process:** `frog.service` (systemd), user `frog`, `127.0.0.1:3080`, `MemoryMax=300M` (about 80 MB used), sandboxed, restarts on failure. Logs: `journalctl -u frog -f`.
- **Web:** Nginx site `frog` for `frog.abzurd.com.ng` (A record `frog` → 45.77.62.61 in the Whogohost DNS for abzurd.com.ng; HTTP→HTTPS, proxy, gzip, cache rules, security headers). A second site, `frog-sslip`, keeps the old `frog.45-77-62-61.sslip.io` address serving Frog during the move (it reuses the `frog_app` upstream, so it must not redefine it); once every device uses the new address it becomes a redirect, then goes. The other sites on the box (`abzurd.com.ng`, `japa`) are untouched. Certbot renews every certificate automatically.
- **Shared box:** the VPS also runs Python bots (`selfbot2`, `selfbot3`) in `screen`, restarted weekly by `selfbot2-restart.timer` / `selfbot3-restart.timer` (Sunday 10:00 Lagos). Frog's memory cap protects them.
- **Server address** lives in git-ignored `deploy/deploy.env`; never commit it.

## 10. Testing

| Suite                                                                                                                                                  | Where                                               | Runs       |
| ------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------- | ---------- |
| Shared logic (dates, quadrant, merge, quick add, suggestions, repeats)                                                                                 | `shared/test`                                       | `npm test` |
| Server (API and auth, store manager and persistence, jobs, sheet sync incl. the Apps Script run with stand-in Google services and a real-HTTP 302 hop) | `server/test`                                       | `npm test` |
| Client logic (dates/format, timer, agenda, sort)                                                                                                       | `client/test`                                       | `npm test` |
| Browser flows (desktop 1280 px and phone 390 px): capture, actions, Agenda, lists, planning, Focus, settings, sign-out, sorting/scrolling, repeats     | Playwright scripts, currently kept outside the repo | manual     |

`deploy.sh` refuses to ship unless build, typecheck and `npm test` pass. **To do:** move the browser flows into the repo (`e2e/`) with an `npm run e2e` script so they grow with the app (PRD backlog #8).

## 11. How to extend

**Add a field to a task**

1. `shared/src/schema.ts`: add it to `TaskSchema`. Make it `.optional()` (old stores and old clients keep working) or write a migration.
2. If users edit it, allow it in `patchTask` (`shared/src/tasks.ts`). Merge needs nothing: scalars merge by `updatedAt`.
3. Use it through an action in `client/src/data/actions.ts`, then the UI.
4. Tests in `shared/test`; update §4 here and the PRD.

**Change the stored shape (breaking)**
Bump `SCHEMA_VERSION`, append a migration in `server/src/migrations/index.ts` (never edit old ones). The server backs up before migrating. Older clients will receive the new shape, so keep the client tolerant.

**Add a screen**
Component in `client/src/screens/`, route in `App.tsx`, nav entry in `Shell.tsx` (`NAV`) if it's a tab, styles in `styles/views.css`. Use `.screen-top` for the sticky header and `.scroll-box` for long secondary lists.

**Add a quick-add token**
Token kind and parsing in `shared/src/quickadd.ts`, chip label in `QuickAdd.tsx`, apply it in `createFromQuickAdd`, tests in `shared/test`.

**Ship**
`npm test && npm run typecheck && npm run lint` → commit (update PRD/ARCHITECTURE changelogs) → `git push` → `deploy/deploy.sh`.

## 12. Known limits and risks

- **Single JSON file** suits one user (tens of thousands of tasks). Many users or attachments would need a database.
- **No time-of-day** on tasks, so no timed reminders; `pushSubscriptions` is reserved but unused.
- **Clock skew** across devices is clamped (+5 min) but last-writer-wins can still pick a stale edit from a device with a slow clock.
- **Shared 1 GB VPS:** Frog is capped at 300 MB; the bots are the main memory users.
- **Browser flow tests** aren't in the repo yet, so regressions in UI flows are only caught when they're run manually.

## 13. Changelog

| Date       | Change                                                                                                                                                                                                                                                                                                                                       |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-12-11 | `Settings.voiceWords` (optional, no migration), `shared/src/voicewords.ts`, applied in `/api/voice`; `VoiceWords` in Settings.                                                                                                                                                                                                               |
| 2026-12-11 | Voice: `server/src/voice/` (logic, routes), `/api/voice/*` with `Config.voiceToken` (`VOICE_TOKEN`), `deploy.sh voice`/`voice-off`. Sheet tests pin `Date` to their fixture time (they broke once the real date passed it).                                                                                                                  |
| 2026-12-06 | Phase 2: `server/src/push/` (rules, service, `web-push`), `/api/push*`, `Config.push`, settings `notify`/`quietStart`/`quietEnd`, service-worker `push` handler, `NotificationSettings`, `deploy.sh push`/`push-off`, `data/push-state.json`.                                                                                                |
| 2026-12-06 | Daily redesign Phase 1: schema v2 + migration, `shared/now.ts`, timer/mode/triage/star commands, Now/Today/PlanHub/Triage screens, capture bar, `lib/daily.ts`; My Day, Focus screen and the device-local timer removed. Sheet Tasks columns `time_spent_minutes`, `estimate_minutes`, `due_time`; focus-session changes re-send their task. |
| 2026-12-06 | Focus lists: List fields, `groupLists`/`listProgress`/`daysLeft` in `shared/lists.ts`, `updateListDetails`/`reorderFocusLists` commands, `ListSettings`, `lib/listGroups.ts`, Lists sheet + `listRow`, queue file v2, Dashboard Focus block. `Modal` renders in a portal.                                                                    |
| 2026-12-06 | `server/src/sheet/` (SheetSync, rows), `StoreManager.onChange`, `/api/sheet` routes, `Config.sheet`, `deploy/google-sheet/Code.gs`, `deploy.sh sheet`/`sheet-off`, `data/sheet-queue.json`.                                                                                                                                                  |
| 2026-10-22 | Frog served at `frog.abzurd.com.ng`; old sslip host kept by a `frog-sslip` Nginx site during the move.                                                                                                                                                                                                                                       |
| 2026-10-12 | Task commands (`shared/commands.ts`), Day module (`shared/day.ts`), `shared/lists.ts`; client sync split into `syncEngine.ts` (adapters) + `sync.ts`; `lib/queries.ts`. Repeat rule enforced in `patchTask`. Drop auto-archive job clears Days.                                                                                              |
| 2026-10-03 | Repeat model (`Task.repeat`, `shared/repeat.ts`, `completeRepeating`, Agenda `upcoming`). This document created.                                                                                                                                                                                                                             |
| 2026-09-30 | Quick add is a `<form>`; phone sheet button submits via `requestSubmit` (fallback for iOS < 16).                                                                                                                                                                                                                                             |
| 2026-09-29 | `lib/sort.ts`, sticky `.screen-top`, `.scroll-box`; `sync.settled` for deep links.                                                                                                                                                                                                                                                           |
| 2026-09-28 | `TaskActions` sheet, Agenda screen (`lib/agenda.ts`), quick-add defaults; deployed to the VPS (systemd, Nginx, certbot on sslip.io).                                                                                                                                                                                                         |
| 2026-09    | V1 (M0–M9): shared logic, server persistence and sync, offline client, PWA, deploy scripts.                                                                                                                                                                                                                                                  |
