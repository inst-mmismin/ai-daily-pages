function editionDay(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return '';
  const day = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(day.getTime()) && day.toISOString().slice(0, 10) === value ? value : '';
}

function messageText(value, fallback, maximum) {
  return typeof value === 'string' && value.trim() ? value.trim().slice(0, maximum) : fallback;
}

self.addEventListener('install', event => event.waitUntil(self.skipWaiting()));
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));

self.addEventListener('push', event => {
  let payload;
  try {
    payload = event.data?.json();
  } catch {
    // A push still needs a user-visible notification if the payload is unreadable.
  }
  const day = editionDay(payload?.day);
  const test = payload?.test === true;
  const title = messageText(payload?.title, test ? 'AI Daily 테스트 알림' : 'AI Daily', 120);
  const body = messageText(payload?.body, 'AI Daily를 열어 뉴스를 확인해 주세요.', 300);
  event.waitUntil(self.registration.showNotification(title, {
    body,
    icon: new URL('icon-192.png', self.registration.scope).href,
    tag: test ? 'ai-daily-test' : `ai-daily-${day || 'news'}`,
    data: { day },
  }));
});

async function openEdition(day) {
  const scope = self.registration.scope;
  const target = new URL(scope);
  if (day) target.searchParams.set('day', day);
  const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  const existing = windows.find(client => client.url === target.href);
  if (existing) return existing.focus();
  return self.clients.openWindow(target.href);
}

self.addEventListener('notificationclick', event => {
  event.notification.close();
  event.waitUntil(openEdition(editionDay(event.notification.data?.day)));
});
