import { DEFAULT_NOTIFY } from '@frog/shared';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { api, ApiError } from '../data/api';
import { updateSettings } from '../data/actions';
import { useData } from '../data/store';
import { showToast } from '../data/ui';

interface PushInfo {
  enabled: boolean;
  publicKey?: string;
  devices?: { device: string; endpointHost: string }[];
}

const TYPES = [
  ['blockStart', 'Block start', '"Acecore time — start …?" when a mode block begins.'],
  ['idle', 'Idle nudge', 'In a block with no timer running for 10 minutes.'],
  ['due', 'Due reminders', 'At a task’s time, and an 08:00 summary with overdue tasks.'],
  ['overrun', 'Timer overrun', 'When a timer reaches twice its estimate.'],
] as const;

function base64UrlToBytes(s: string): Uint8Array<ArrayBuffer> {
  const pad = '='.repeat((4 - (s.length % 4)) % 4);
  const raw = atob((s + pad).replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

function deviceName(): string {
  const ua = navigator.userAgent;
  const os = /iPhone/.test(ua)
    ? 'iPhone'
    : /iPad/.test(ua)
      ? 'iPad'
      : /Android/.test(ua)
        ? 'Android'
        : /Mac/.test(ua)
          ? 'Mac'
          : /Windows/.test(ua)
            ? 'Windows'
            : 'Device';
  const browser = /Edg\//.test(ua)
    ? 'Edge'
    : /Chrome\//.test(ua)
      ? 'Chrome'
      : /Firefox\//.test(ua)
        ? 'Firefox'
        : 'Safari';
  return `${browser} on ${os}`;
}

const isIos = () => /iPhone|iPad|iPod/.test(navigator.userAgent);
const isInstalled = () =>
  window.matchMedia('(display-mode: standalone)').matches ||
  (navigator as Navigator & { standalone?: boolean }).standalone === true;
const pushSupported = () =>
  'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

function Row({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="setting">
      <div className="setting__text">
        <span className="setting__label">{label}</span>
        {hint && <span className="setting__hint">{hint}</span>}
      </div>
      <div className="setting__control">{children}</div>
    </div>
  );
}

/**
 * Settings → Notifications: turn push on for this device (asked from a tap,
 * as iOS requires), send a test, switch each type off, quiet hours.
 */
export function NotificationSettings() {
  const settings = useData((s) => s.settings);
  const online = useData((s) => s.sync.online);
  const [info, setInfo] = useState<PushInfo | null>(null);
  const [sub, setSub] = useState<PushSubscription | null>(null);
  const [busy, setBusy] = useState(false);
  const notify = { ...DEFAULT_NOTIFY, ...settings.notify };

  const load = useCallback(async () => {
    try {
      setInfo(await api<PushInfo>('/push'));
    } catch {
      setInfo(null);
    }
    if (pushSupported()) {
      const reg = await navigator.serviceWorker.getRegistration();
      setSub((await reg?.pushManager.getSubscription()) ?? null);
    }
  }, []);
  useEffect(() => {
    if (online) void load();
  }, [online, load]);

  const turnOn = async () => {
    if (!info?.publicKey) return;
    setBusy(true);
    try {
      // Must run inside the tap: iOS only shows the permission prompt then.
      const permission = await Notification.requestPermission();
      if (permission !== 'granted') {
        showToast('Notifications are blocked. Allow them in the system settings for Frog.');
        return;
      }
      const reg = await navigator.serviceWorker.ready;
      const s =
        (await reg.pushManager.getSubscription()) ??
        (await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: base64UrlToBytes(info.publicKey),
        }));
      await api('/push/subscribe', {
        method: 'POST',
        body: { ...s.toJSON(), device: deviceName() },
      });
      setSub(s);
      showToast('Notifications on for this device');
      await load();
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : 'Could not turn notifications on.');
    } finally {
      setBusy(false);
    }
  };

  const turnOff = async () => {
    if (!sub) return;
    setBusy(true);
    try {
      await api('/push/unsubscribe', { method: 'POST', body: { endpoint: sub.endpoint } });
      await sub.unsubscribe();
      setSub(null);
      showToast('Notifications off for this device');
      await load();
    } finally {
      setBusy(false);
    }
  };

  const test = async () => {
    if (!sub) return;
    const r = await api<{ sent: number }>('/push/test', {
      method: 'POST',
      body: { endpoint: sub.endpoint },
    });
    showToast(
      r.sent ? 'Test sent. It should arrive in a few seconds.' : 'The test could not be sent.',
    );
  };

  let device: ReactNode;
  if (!online) device = <span className="setting__hint">Needs a connection.</span>;
  else if (!info) device = null;
  else if (!info.enabled)
    device = <span className="setting__hint">Not set up on the server yet (deploy.sh push).</span>;
  else if (isIos() && !isInstalled())
    device = (
      <span className="setting__hint">
        On iPhone, add Frog to the Home Screen (Share → Add to Home Screen), open it from the icon,
        then come back here.
      </span>
    );
  else if (!pushSupported())
    device = <span className="setting__hint">This browser can’t receive notifications.</span>;
  else if (sub)
    device = (
      <div className="notify__buttons">
        <button className="btn btn--secondary btn--small" onClick={() => void test()}>
          Send a test
        </button>
        <button className="btn btn--text btn--small" disabled={busy} onClick={() => void turnOff()}>
          Turn off
        </button>
      </div>
    );
  else
    device = (
      <button className="btn btn--ink btn--small" disabled={busy} onClick={() => void turnOn()}>
        Turn on notifications
      </button>
    );

  const devices = info?.devices?.length ?? 0;
  return (
    <>
      <h2 className="settings__group">Notifications</h2>
      <Row
        label="This device"
        hint={
          info?.enabled
            ? `${devices} ${devices === 1 ? 'device gets' : 'devices get'} notifications.`
            : undefined
        }
      >
        {device}
      </Row>
      {TYPES.map(([key, label, hint]) => (
        <Row key={key} label={label} hint={hint}>
          <button
            role="switch"
            aria-checked={notify[key]}
            aria-label={label}
            className="switch"
            onClick={() => updateSettings({ notify: { ...notify, [key]: !notify[key] } })}
          >
            <span className="switch__thumb" />
          </button>
        </Row>
      ))}
      <Row label="Quiet hours" hint="Nothing is sent between these times.">
        <div className="notify__quiet">
          <input
            className="field setting__time num"
            type="time"
            aria-label="Quiet from"
            value={settings.quietStart ?? '22:30'}
            onChange={(e) =>
              /^\d{2}:\d{2}$/.test(e.target.value) && updateSettings({ quietStart: e.target.value })
            }
          />
          <span aria-hidden="true">–</span>
          <input
            className="field setting__time num"
            type="time"
            aria-label="Quiet until"
            value={settings.quietEnd ?? '07:00'}
            onChange={(e) =>
              /^\d{2}:\d{2}$/.test(e.target.value) && updateSettings({ quietEnd: e.target.value })
            }
          />
        </div>
      </Row>
    </>
  );
}
