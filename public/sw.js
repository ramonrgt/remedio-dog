// Service worker: só recebe os avisos (Web Push) e abre o app no toque.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data.json(); } catch { d = { titulo: 'Remédios do dog', texto: e.data ? e.data.text() : '' }; }
  e.waitUntil(self.registration.showNotification(d.titulo || 'Remédios do dog', {
    body: d.texto || '',
    tag: d.tag || undefined,
    renotify: !!(d.tag && d.renotificar),
    requireInteraction: !!d.renotificar,
    icon: '/icone-192.png',
    badge: '/icone-192.png',
    data: { href: d.href || '/' },
  }));
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const alvo = new URL(e.notification.data?.href || '/', self.location.origin).href;
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((cs) => {
    for (const c of cs) if (c.url.startsWith(self.location.origin)) { c.navigate(alvo); return c.focus(); }
    return self.clients.openWindow(alvo);
  }));
});
