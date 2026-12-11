# Frog by voice: Siri Shortcuts on the Apple Watch

Your watch runs a Siri Shortcut, the Shortcut calls Frog over HTTPS, and Frog answers with one short sentence for Siri to speak. Nothing goes through an AI. Frog reads your words with the same rules as the capture bar.

## 1. Turn it on (once)

On your laptop, in this repo:

```bash
deploy/deploy.sh voice
```

It makes a new token on the server, restarts Frog and prints the token **once**:

```
  URL:    https://frog.abzurd.com.ng/api/voice/tasks
  Header: Authorization: Bearer 3f9c…
```

Keep that terminal open while you build the Shortcuts, then clear it. If the token ever leaks, run `deploy/deploy.sh voice` again. That makes a new token, and the old one stops working, so paste the new one into each Shortcut. `deploy/deploy.sh voice-off` turns voice off completely.

## 2. Shortcut "Add to Frog"

Use this to say a task and have it added.

On the iPhone, open **Shortcuts**, tap **+**, and name the Shortcut **Add to Frog**. Then add these actions in order (search for each by name):

1. **Dictate Text.** Set _Stop Listening_ to **After Pause**.
2. **Get Contents of URL.**
   - URL: `https://frog.abzurd.com.ng/api/voice/tasks`
   - Tap **Show More**, then set **Method** to **POST**.
   - Under **Headers**, tap **Add new header**. Key: `Authorization`. Text: `Bearer ` followed by your token (one space after "Bearer").
   - Set **Request Body** to **JSON**, then tap **Add new field** → **Text**. Key: `title`. For the value, tap the field and choose the **Dictated Text** variable.
3. **Get Dictionary Value.** Get **Value** for key `say` in **Contents of URL**.
4. **Show Result** with **Dictionary Value**. (Siri speaks it when you run the Shortcut by voice.)

Then tap the Shortcut's name at the top → **ⓘ Details**, and turn on **Show on Apple Watch**.

**Try it:** raise the watch and say _"Add to Frog"_. Then say _"Call mum tomorrow at 3 PM"_.
You should hear _"Added “Call mum” to triage, tomorrow at 3pm."_

What Frog understands:

| You say                                           | You get                                          |
| ------------------------------------------------- | ------------------------------------------------ |
| "Buy fuel"                                        | "Buy fuel" in triage (filed at the 21:00 triage) |
| "Call mum tomorrow at 3 PM"                       | due tomorrow, 15:00                              |
| "Pay rent next Friday"                            | due Friday                                       |
| "Review contract in Siren on Friday"              | in the Siren list, due Friday                    |
| "Send invoice to the Heirs list Monday 9:30 a.m." | in Heirs, due Monday 09:30                       |
| "Gym today", "Gym tonight", "Gym 12 Jan"          | dated today / today / 12 January                 |

To file a task into a list by voice, say _"in"_ or _"to"_ plus the list name, **at the end**. The date or time can come after it. A list name in the middle of a sentence stays part of the title.

## 3. Shortcut "Frog task"

Use this to pick a task on the watch and change it.

Create a new Shortcut named **Frog task**, then add these actions in order:

1. **Text.** Type `Bearer ` followed by your token. Rename this action's output to **Token**: long-press the action → **Rename**.
2. **Get Contents of URL.**
   - URL: `https://frog.abzurd.com.ng/api/voice/tasks?view=today`
   - Method: **GET**.
   - Header: `Authorization` = the **Token** variable.
3. **Get Dictionary Value.** Get **Value** for key `items` in **Contents of URL**. Then add **Set Variable**, name it `Tasks`, and set it to **Dictionary Value**.
4. **Get Dictionary Value.** Get **Value** for key `titles` in **Contents of URL**.
5. **Choose from List.** Choose from **Dictionary Value**, with the prompt `Which task?`.
6. **Get Dictionary Value.** Get **Value** for key **Chosen Item** in **Tasks**. Then add **Set Variable**, name it `Id`, and set it to **Dictionary Value**.
7. **Text.** Leave it empty. Then add **Set Variable**, name it `Value`, and set it to that empty **Text**.
8. **Choose from Menu** with the prompt `Do what?`. Add these items. In each one, put a **Text** action with the word shown, then **Set Variable** `Action` set to that **Text**:
   - **Done** → `done`
   - **Today** → `today`
   - **Tomorrow** → `tomorrow`
   - **Star** → `star`
   - **Start timer** → `start`
   - **Another day** → `date`. Also, inside this item, add **Dictate Text** and **Set Variable** `Value` set to **Dictated Text** (you'll say e.g. "Friday at 5 PM").
   - **Move to list** → `list`. Also add **Dictate Text** → **Set Variable** `Value` (you'll say e.g. "Siren").
   - **Rename** → `rename`. Also add **Dictate Text** → **Set Variable** `Value` (you'll say the new name).
9. After **End Menu**, add **Get Contents of URL.**
   - URL: `https://frog.abzurd.com.ng/api/voice/tasks/update`
   - Method: **POST**.
   - Header: `Authorization` = **Token**.
   - Request Body: **JSON** with three **Text** fields: `id` = **Id**, `action` = **Action**, `value` = **Value**.
10. **Get Dictionary Value.** Get **Value** for key `say` in **Contents of URL**.
11. **Show Result** with **Dictionary Value**.

Turn on **Show on Apple Watch** for this Shortcut too.

**Other lists:** in step 2, change `view=today` to `view=starred`, `view=triage` or `view=recent` (the 25 most recently changed open tasks). You can also duplicate the Shortcut, once per view.

**Today's list** shows:

- tasks due today and overdue ones, marked _(overdue)_;
- the task with a running timer at the top, marked ▶.

## 4. Optional: "Frog done", fully hands-free

This Shortcut marks a task done by name, with no picking:

1. **Dictate Text.**
2. **Get Contents of URL.** POST to `https://frog.abzurd.com.ng/api/voice/tasks/update` with the `Authorization` header, and a **JSON** body: `task` = **Dictated Text**, `action` = `done`.
3. **Get Dictionary Value** `say` → **Show Result**.

Say _"Frog done"_, then _"call mum"_.

- When several tasks match equally, Frog answers _"Which one? “Pay electricity bill”, “Pay water bill”."_ and changes nothing.
- When one of them is due today or overdue, Frog picks that one.

You can make the same kind of Shortcut for any action: put `star` or `tomorrow` in place of `done`, or `start` to start the timer.

## Voice words: fix what Siri mishears

Open Frog and go to **Settings → Voice**. There you add words Siri gets wrong and how Frog should write them, for example:

| Heard    | Write as |
| -------- | -------- |
| ace core | Acecore  |
| abzurd   | ABZUURD  |

Frog fixes these in everything you say through the Shortcuts: new tasks, task names, renames and list names. The match is on whole words, in any case. "Ace Core", "ace-core" and "ace core's" all become Acecore, but "hardcore" stays as it is.

Use **Try a sentence** to check a fix before you rely on it. When Siri gets a word wrong, add it here and the next task comes out right.

## Running them

- **On the watch:** say _"Hey Siri, Add to Frog"_, or open the **Shortcuts** app on the watch. You can also add a Shortcuts complication to a watch face for one tap.
- **Where it runs:** the watch runs the Shortcut itself. It needs your iPhone nearby, or Wi-Fi or cellular on the watch.
- **On the iPhone:** the same Shortcuts work by voice, from the Home Screen or from the Action button.

## When something is off

| Siri says                                 | Meaning                                                                     |
| ----------------------------------------- | --------------------------------------------------------------------------- |
| "Frog did not accept the token."          | The header is wrong: check it reads `Bearer <token>`, with one space.       |
| "Too many wrong tokens. Wait 15 minutes." | 10 wrong tokens from your address; it unlocks after 15 minutes.             |
| "Voice is not set up on the server."      | Run `deploy/deploy.sh voice`.                                               |
| Nothing, or a timeout                     | No connection on the watch, or Frog is down: run `deploy/deploy.sh status`. |

Every request and its answer is logged on the server, never the token:

```bash
ssh root@<server> "journalctl -u frog --since today -o cat | grep '^.frog. voice'"
```
