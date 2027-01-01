/* Notifications while the portal is closed, or in a tab nobody looks at. */
self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()))

self.addEventListener('push', (e) => {
  let news = {}
  try {
    news = e.data.json()
  } catch {
    return
  }
  e.waitUntil(show(news))
})

async function show(news) {
  const open = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
  // The page shows it by itself. Apple takes the permission away when a push shows nothing, so there it always shows.
  const apple = /AppleWebKit/.test(navigator.userAgent) && !/Chrome|Chromium/.test(navigator.userAgent)
  if (!apple && open.some((c) => c.visibilityState === 'visible')) return
  const urgent = !!news.call || news.kind === 'task_alarm'
  await self.registration.showNotification(news.title || 'Staff Management System', {
    body: news.body || '',
    icon: news.photo || '/icon-192.png',
    image: news.image,
    tag: news.call ? `call-${news.call}` : news.task ? `task-${news.task}` : news.chat ? `chat-${news.chat}` : undefined,
    renotify: !!(news.call || news.task || news.chat),
    requireInteraction: urgent,
    vibrate: urgent ? [400, 200, 400, 200, 400] : [120],
    data: { url: typeof news.url === 'string' && news.url.startsWith('/') ? news.url : '/' },
  })
}

self.addEventListener('notificationclick', (e) => {
  e.notification.close()
  const url = e.notification.data?.url || '/'
  e.waitUntil(
    (async () => {
      const [tab] = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
      if (!tab) return self.clients.openWindow(url)
      tab.postMessage({ go: url })
      return tab.focus()
    })(),
  )
})
