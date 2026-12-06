# Notifications (web push)

Frog's server sends four kinds of notification to every device you turn them on for. Each can be switched off in **Settings → Notifications**, and nothing is sent during quiet hours (default 22:30–07:00).

| Notification | When                                                                                                                | Tap         | Start button                 |
| ------------ | ------------------------------------------------------------------------------------------------------------------- | ----------- | ---------------------------- |
| Block start  | First 5 minutes of a list's mode block ("Acecore time — start _top task_?"); the server also switches the mode then | Opens Now   | Starts the task              |
| Idle nudge   | Inside a block, no timer for 10 minutes; at most once per half hour                                                 | Opens Now   | Starts the task              |
| Due          | At a task's time; an 08:00 summary of tasks due today and overdue                                                   | Opens Today | Starts the task (timed ones) |
| Overrun      | The running timer reaches twice its estimate                                                                        | Opens Now   | —                            |

## Turn it on (once, on the server)

```bash
deploy/deploy.sh push
```

This makes the VAPID key pair **on the server** (the private key never leaves it), stores it in `/srv/frog/.env`, restarts Frog and prints `Push notifications on`. Running it again keeps the existing keys: new keys would cut off every device. `deploy/deploy.sh push-off` removes them.

## Turn it on for each device

Open **Settings → Notifications → Turn on notifications** on each phone or computer, allow the prompt, then **Send a test**.

### iPhone and iPad: what iOS requires

- **iOS / iPadOS 16.4 or later.**
- **Installed on the Home Screen**: open Frog in Safari → Share → **Add to Home Screen**, then **open Frog from that icon**. Push isn't available in a Safari tab; Settings says so if you try.
- **Permission is asked from a tap** inside the installed app (the **Turn on notifications** button), never automatically.
- **No action buttons**: iOS shows the notification but not "Start". Tapping it opens Now, where Start is one more tap.
- Delivery is best-effort: Focus modes and Low Power Mode can hold notifications. Every push shows a notification (iOS removes sites that push silently).
- No Apple developer account is needed; it's standard Web Push through Apple's push service.

### Android and desktop Chrome / Edge

Work in the browser or installed app. Notifications show a **Start** button that starts the task in one tap.

## Troubleshooting

- **"Not set up on the server yet"** in Settings: run `deploy/deploy.sh push`.
- **The test doesn't arrive**: check the device's system notification settings for Frog (or the browser), and Focus / Do Not Disturb.
- **A device stops getting them**: when a push service reports a subscription as gone (uninstalled app, cleared data), the server removes it; turn it on again on that device.
- Server log: `journalctl -u frog -f` (`Push to … failed` lines).
