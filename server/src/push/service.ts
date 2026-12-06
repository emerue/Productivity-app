import { scheduledMode, type PushSubscriptionRecord } from '@frog/shared';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import webpush from 'web-push';
import { writeFileAtomic } from '../store/atomic.js';
import type { Logger, StoreManager } from '../store/manager.js';
import { pushesDue, type Push, type PushState } from './rules.js';

/**
 * Web push: device subscriptions, a once-a-minute scheduler and sending.
 * Off unless the VAPID keys are in the env (deploy.sh push sets them).
 * Subscriptions live in store.pushSubscriptions (server-only, never synced);
 * what was sent lives in data/push-state.json so a restart doesn't repeat it.
 */

export interface VapidConfig {
  publicKey: string;
  privateKey: string;
  /** mailto: or https: contact the push services may use. */
  subject: string;
}

export type SendFn = (
  sub: PushSubscriptionRecord,
  payload: string,
  options: webpush.RequestOptions,
) => Promise<{ statusCode: number }>;

export interface PushServiceOptions {
  vapid: VapidConfig;
  manager: StoreManager;
  dataDir: string;
  logger: Logger;
  sendFn?: SendFn;
  intervalMs?: number;
  now?: () => Date;
}

const KEEP_SENT_DAYS = 3;

export class PushService {
  private state: PushState = { sent: {}, lastTimerActivity: null };
  private timer: NodeJS.Timeout | null = null;
  private lastTimerJson = 'null';
  private unsubscribe: (() => void) | null = null;
  private readonly stateFile: string;
  private readonly send: SendFn;
  private readonly now: () => Date;

  private constructor(private readonly o: PushServiceOptions) {
    this.stateFile = path.join(o.dataDir, 'push-state.json');
    this.now = o.now ?? (() => new Date());
    webpush.setVapidDetails(o.vapid.subject, o.vapid.publicKey, o.vapid.privateKey);
    this.send =
      o.sendFn ??
      ((sub, payload, options) =>
        webpush.sendNotification(sub as webpush.PushSubscription, payload, options));
  }

  static async start(o: PushServiceOptions): Promise<PushService> {
    const svc = new PushService(o);
    await svc.load();
    svc.lastTimerJson = JSON.stringify(o.manager.store.settings.timer ?? null);
    svc.unsubscribe = o.manager.onChange((kind) => {
      if (kind !== 'settings') return;
      const json = JSON.stringify(o.manager.store.settings.timer ?? null);
      if (json !== svc.lastTimerJson) {
        svc.lastTimerJson = json;
        svc.state.lastTimerActivity = svc.now().toISOString();
      }
    });
    svc.timer = setInterval(() => void svc.tick(), o.intervalMs ?? 60_000);
    svc.timer.unref?.();
    return svc;
  }

  get publicKey(): string {
    return this.o.vapid.publicKey;
  }

  private async load(): Promise<void> {
    if (!existsSync(this.stateFile)) return;
    try {
      this.state = {
        ...this.state,
        ...(JSON.parse(await readFile(this.stateFile, 'utf8')) as PushState),
      };
    } catch (err) {
      this.o.logger.error('push-state.json unreadable; starting fresh', err);
    }
  }

  private async save(): Promise<void> {
    const cutoff = this.now().getTime() - KEEP_SENT_DAYS * 86_400_000;
    for (const [k, at] of Object.entries(this.state.sent)) {
      if (Date.parse(at) < cutoff) delete this.state.sent[k];
    }
    await writeFileAtomic(this.stateFile, JSON.stringify(this.state));
  }

  /** One minute's work: switch the mode at a block start, then send what's due. */
  async tick(): Promise<Push[]> {
    const m = this.o.manager;
    const now = this.now();
    const next = scheduledMode(m.store.settings, m.store.lists, now);
    if (next) {
      // So every device switches, even with the app closed.
      m.mutate((s) => {
        s.settings = { ...s.settings, ...next, updatedAt: now.toISOString() };
      });
      m.stamp('settings', 'settings');
    }
    const due = pushesDue(m.store, now, this.state);
    for (const p of due) {
      await this.sendToAll(p);
      this.state.sent[p.key] = now.toISOString();
    }
    if (due.length > 0) await this.save();
    return due;
  }

  private payload(p: Push): string {
    return JSON.stringify({
      title: p.title,
      body: p.body,
      tag: p.type,
      url: p.url,
      startUrl: p.startTaskId ? `/focus/${p.startTaskId}` : undefined,
    });
  }

  /** Sends to every device; drops subscriptions the push service says are gone. */
  async sendToAll(p: Push, only?: string): Promise<{ sent: number; failed: number }> {
    const subs = this.o.manager.store.pushSubscriptions.filter((s) => !only || s.endpoint === only);
    let sent = 0;
    let failed = 0;
    const gone: string[] = [];
    for (const sub of subs) {
      try {
        await this.send(sub, this.payload(p), { TTL: 15 * 60, urgency: 'high', topic: p.type });
        sent++;
      } catch (err) {
        const code = (err as { statusCode?: number }).statusCode;
        if (code === 404 || code === 410) gone.push(sub.endpoint);
        else {
          failed++;
          this.o.logger.error(
            `Push to ${new URL(sub.endpoint).host} failed (${code ?? 'network'})`,
            err,
          );
        }
      }
    }
    if (gone.length > 0) {
      this.o.manager.mutate((s) => {
        s.pushSubscriptions = s.pushSubscriptions.filter((x) => !gone.includes(x.endpoint));
      });
      this.o.logger.info(`Removed ${gone.length} expired push subscription(s)`);
    }
    return { sent, failed };
  }

  /** Adds or refreshes this device's subscription. */
  subscribe(sub: PushSubscriptionRecord): void {
    this.o.manager.mutate((s) => {
      s.pushSubscriptions = [
        ...s.pushSubscriptions.filter((x) => x.endpoint !== sub.endpoint),
        { ...sub, createdAt: sub.createdAt ?? this.now().toISOString() },
      ];
    });
  }

  unsubscribeDevice(endpoint: string): void {
    this.o.manager.mutate((s) => {
      s.pushSubscriptions = s.pushSubscriptions.filter((x) => x.endpoint !== endpoint);
    });
  }

  devices(): { endpointHost: string; device: string; createdAt: string | null }[] {
    return this.o.manager.store.pushSubscriptions.map((s) => ({
      endpointHost: new URL(s.endpoint).host,
      device: s.device ?? 'Device',
      createdAt: s.createdAt ?? null,
    }));
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.unsubscribe?.();
  }
}
