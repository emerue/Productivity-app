/// <reference lib="webworker" />
import {
  cleanupOutdatedCaches,
  createHandlerBoundToURL,
  precacheAndRoute,
} from 'workbox-precaching';
import { NavigationRoute, registerRoute } from 'workbox-routing';

declare const self: ServiceWorkerGlobalScope & {
  __WB_MANIFEST: Array<{ url: string; revision: string | null }>;
};

// ---------------------------------------------------------------------------
// App shell: precache the built app, fonts and icons; serve index.html for
// navigations. /api/* has no route, so it always goes to the network:
// IndexedDB is the offline data layer, API responses are never cached.

cleanupOutdatedCaches();
precacheAndRoute(self.__WB_MANIFEST);
registerRoute(
  new NavigationRoute(createHandlerBoundToURL('/index.html'), { denylist: [/^\/api\//] }),
);

// ---------------------------------------------------------------------------
// Updates: the page shows "Update available" and posts SKIP_WAITING on Reload.

self.addEventListener('message', (event) => {
  if ((event.data as { type?: string } | null)?.type === 'SKIP_WAITING') void self.skipWaiting();
});

// ---------------------------------------------------------------------------
// Notifications (web push from the server: block start, idle nudge, due,
// overrun). Every push shows a notification: iOS drops sites that push silently.

interface FrogPush {
  title?: string;
  body?: string;
  tag?: string;
  /** Opened by a tap. */
  url?: string;
  /** Opened by the "Start" action: /focus/<task> starts it and shows Now. */
  startUrl?: string;
}

self.addEventListener('push', (event) => {
  let data: FrogPush = {};
  try {
    data = (event.data?.json() as FrogPush | undefined) ?? {};
  } catch {
    data = { title: 'Frog', body: event.data?.text() };
  }
  // `actions` isn't in every TS lib's NotificationOptions; iPhone ignores it.
  const options = {
    body: data.body ?? '',
    tag: data.tag,
    icon: '/icons/icon-192.png',
    badge: '/icons/icon-192.png',
    data: { url: data.url ?? '/', startUrl: data.startUrl },
    actions: data.startUrl ? [{ action: 'start', title: 'Start' }] : [],
  } as NotificationOptions;
  event.waitUntil(self.registration.showNotification(data.title ?? 'Frog', options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const data = (event.notification.data as { url?: string; startUrl?: string } | null) ?? {};
  const url = event.action === 'start' && data.startUrl ? data.startUrl : (data.url ?? '/');
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      const existing = windows[0];
      if (existing) {
        await existing.focus();
        if (url !== '/') await existing.navigate(url);
        return;
      }
      await self.clients.openWindow(url);
    })(),
  );
});
