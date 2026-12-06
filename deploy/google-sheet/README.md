# Google Sheet sync

Frog's server sends every task change to a Google Sheet through an Apps Script web app. The sheet holds one row per task (upserted by `task_id`) and a formula-only Dashboard. It's one-way: editing the sheet doesn't change Frog.

The URL and secret live only in the server's `/srv/frog/.env` (root, mode 600). The browser never sees them and they're not in the repo.

## 1. Set up the sheet (about 5 minutes)

1. Create a Google Sheet (any name). **File → Settings → Time zone: (GMT+01:00) Lagos.**
2. **Extensions → Apps Script.** Delete the sample code, paste all of [Code.gs](Code.gs), save.
3. In the editor's function menu choose **`setupDashboard`** → **Run**. Allow the permissions it asks for (it's your own script acting on your own sheet). This creates the **Tasks** header and the **Dashboard** sheet.
4. **Deploy → New deployment →** type **Web app**:
   - Execute as: **Me**
   - Who has access: **Anyone** (needed so Frog's server can post without a Google sign-in; the secret is what protects it)
   - **Deploy**, then copy the **Web app URL** (ends in `/exec`).

## 2. Connect Frog (from the project folder on your laptop)

```bash
deploy/deploy.sh sheet https://script.google.com/macros/s/XXXXXXXX/exec
```

It asks for `FROG_SECRET`. Press **Enter** to generate one; it prints the value once.

- In the Apps Script editor: **Project Settings (gear) → Script Properties → Add script property**: name `FROG_SECRET`, value = the printed secret → **Save**.
- Back in the terminal, press Enter. The secret is written to the server's `.env`, Frog restarts, and you should see `Google Sheet sync on`.

Then in Frog: **Settings → Data → Google Sheet → Sync all to Sheet** to send every existing task.

Turn it off any time with `deploy/deploy.sh sheet-off`. To rotate the secret, run `deploy/deploy.sh sheet <url>` again and update the Script Property.

**Changing the script later:** edit Code.gs, then **Deploy → Manage deployments → (pencil) → Version: New version → Deploy**. The URL stays the same. (A _new_ deployment would get a new URL.)

## 3. What goes where

**Tasks** sheet, one row per task:

| Column                               | From Frog                                                          |
| ------------------------------------ | ------------------------------------------------------------------ |
| task_id                              | task id                                                            |
| title                                | title                                                              |
| tags                                 | the task's list name (Frog has one list per task)                  |
| status                               | `open`, `done` or `archived`                                       |
| due_date                             | due date (date cell)                                               |
| created_at, completed_at, updated_at | timestamps (date-time cells)                                       |
| deleted                              | `TRUE` once deleted in Frog; the row is kept                       |
| quadrant                             | Do, Schedule, Delegate or Drop, as of the last send                |
| important                            | importance flag                                                    |
| in_my_day                            | in today's My Day (refreshed when My Day changes and each new day) |

Tasks completed more than 90 days ago are moved to Frog's yearly archive; the sheet keeps them as `done`, not deleted.

**Lists** sheet, one row per list (upserted by `list_id`): `list_id`, `name`, `focus`, `goal`, `why`, `period_end`, `open_tasks`, `done_this_period` (completions from the list's period start to its end; blank without a start), `deleted`, `order` (its place in Frog, focus lists first). Every task change refreshes the counts.

**Dashboard** (formulas only, re-create with `setupDashboard`): **Focus lists** first (one row per focus list in Frog's order: goal, days left, open, done this period), then open tasks per list, this week (completed, overdue, in My Day, open), the overdue list, and the **Acecore** list's tasks (create a list named exactly `Acecore` in Frog).

If you set up the sheet before focus lists existed, paste the new Code.gs, **Deploy → Manage deployments → New version**, and run `setupDashboard` again: it adds the Lists sheet and rewrites the Dashboard (your Tasks rows are untouched).

## 4. How sending works

- Every change on any device reaches the server on sync, and the server queues that task (`/srv/frog/data/sheet-queue.json`, kept across restarts).
- About 5 seconds after the last change, it sends up to 200 tasks in one request. Edits made offline on a phone are sent when the phone next syncs.
- If Google is unreachable or refuses, the tasks stay queued and it retries after 30 s, 1 min, 2 min … up to every 30 min. Frog itself is never slowed down.
- Settings → Google Sheet shows "Up to date", how many are waiting, or the last error.
- Server log: `journalctl -u frog -f` (failures are logged as `Sheet sync failed …`).

## 5. Test plan

Do these on the phone and check the **Tasks** sheet after ~10 seconds (reload the sheet if needed).

| #   | Do in Frog                                                                   | Expect in the sheet                                                                                                                                                 |
| --- | ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Create "Sheet test 1" in Heirs, due tomorrow                                 | New row: tags `Heirs`, status `open`, due tomorrow, deleted `FALSE`                                                                                                 |
| 2   | Rename it "Sheet test 1b" and change the due date                            | Same row (same task_id) updated, no new row                                                                                                                         |
| 3   | Move it to the Acecore list (⋯ → Move to list)                               | tags `Acecore`; it appears in the Dashboard's Acecore block                                                                                                         |
| 4   | Add it to My Day                                                             | in_my_day `TRUE`; Dashboard "In My Day" goes up by 1                                                                                                                |
| 5   | Complete it                                                                  | status `done`, completed_at filled; Dashboard "Completed" this week +1                                                                                              |
| 6   | Undo the completion, then delete the task                                    | status back to `open`, then deleted `TRUE`; row still there; it leaves the Acecore block                                                                            |
| 7   | Rename the Acecore list to "Acecore 2" and back                              | every Acecore task's tags follow                                                                                                                                    |
| 8   | Phone in airplane mode: create "Offline test", complete another task         | Nothing yet                                                                                                                                                         |
| 9   | Turn airplane mode off, open Frog                                            | Both changes appear within ~10 s of the phone syncing                                                                                                               |
| 10  | Apps Script: temporarily change `FROG_SECRET` to something else; edit a task | Settings shows "Last attempt failed: Apps Script refused: Unauthorized"; restore the property; within the retry interval it shows "Up to date" and the edit arrives |
| 11  | Settings → Sync all to Sheet                                                 | Toast "Sending N tasks…"; row count = your task count (+ older deleted rows)                                                                                        |
| 12  | Make a list a focus list with a goal and period end (⋯ → List settings)      | Lists row: focus `TRUE`, goal, period_end, order 1; the Dashboard's Focus lists block shows it with days left                                                       |
| 13  | Complete a task in that list                                                 | Its `done_this_period` goes up by 1 and `open_tasks` down by 1                                                                                                      |

When done, delete the test tasks in Frog (their rows stay, marked deleted).
