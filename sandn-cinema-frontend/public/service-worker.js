const CACHE_NAME = 'snevio-v3'; // Version 3
const urlsToCache = ['/', '/index.html'];

// 1. Install
self.addEventListener('install', event => {
  self.skipWaiting();
});

// 2. Activate & Clean Old Garbage
self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(cacheNames => {
      return Promise.all(
        cacheNames.map(cache => {
          if (cache !== CACHE_NAME) {
            console.log('🗑️ Clearing old cache:', cache);
            return caches.delete(cache);
          }
        })
      );
    })
  );
  self.clients.claim();
});

// 3. Smart Fetch (Ignore Google APIs & POST requests)
self.addEventListener('fetch', event => {
  // 🔥 FIREWALL: Sirf apni website (same origin) aur GET requests ko handle karo
  // Google, Firebase, Cloudinary ya POST API calls ko bypass kar do!
  if (event.request.method !== 'GET' || !event.request.url.startsWith(self.location.origin)) {
    return;
  }

  // 🛑 Dev mode: service workers cause "Failed to fetch" noise on localhost
  if (self.location.hostname === 'localhost' || self.location.hostname === '127.0.0.1') {
    return;
  }

  event.respondWith(
    caches.match(event.request)
      .then(response => response || fetch(event.request))
      .catch(() => Response.error()) // clean network-error response — no unhandled rejection spam
  );
});