// DiegoSportCoach - stabiliteitsupdate v118
// Cache alleen openbare statische appbestanden. Geen Supabase-databasegegevens,
// inlogverzoeken, wachtwoorden, sessies, aanmeldingen of trainingstegoeden.
const APP_URL = self.registration.scope;
const APP_BASE = new URL(APP_URL);
const CACHE_PREFIX = 'dsc-shell-';
const CACHE_NAME = CACHE_PREFIX + '20261231-v118';

const PUBLIC_FILES = new Set([
  'index.html', 'app.js', 'style.css', 'manifest.json', 'supabase-2.121.0.js',
  '7695612B-289E-4BA7-A2F8-6120C481C2FC.PNG',
  'icon-192.png', 'icon-512.png'
]);

function fileName(url) {
  if (url.origin !== APP_BASE.origin || !url.pathname.startsWith(APP_BASE.pathname)) return null;
  return url.pathname.slice(APP_BASE.pathname.length);
}

function isShellURL(url) {
  const name = fileName(url);
  return name === '' || PUBLIC_FILES.has(name);
}

// Alleen de genoemde statische bestanden opslaan. Een foutpagina nooit cachen.
async function saveResponse(cache, key, response) {
  if (response.ok) {
    try { await cache.put(key, response.clone()); }
    catch (error) { console.warn('DSC-cache opslaan:', error); }
  }
}

async function timedFetch(request, ms = 7500) {
  const controller = new AbortController();
  const upstream = request instanceof Request ? request.signal : null;
  const abort = () => controller.abort();
  if (upstream?.aborted) abort();
  else upstream?.addEventListener('abort', abort, { once: true });
  const timer = setTimeout(abort, ms);
  try {
    return await fetch(request, { cache: 'no-store', signal: controller.signal });
  } finally {
    clearTimeout(timer);
    upstream?.removeEventListener('abort', abort);
  }
}

// Lees de werkelijk uitgerolde app.js- en CSS-versies uit de openbare index.
function versionedCoreFiles(html) {
  const refs = [...html.matchAll(/(?:src|href|data-sdk|data-app)\s*=\s*["']([^"']+)["']/gi)]
    .map(match => new URL(match[1], APP_URL))
    .filter(url => ['app.js', 'style.css', 'supabase-2.121.0.js'].includes(fileName(url)));
  if (!refs.some(url => fileName(url) === 'app.js') ||
      !refs.some(url => fileName(url) === 'style.css') ||
      !refs.some(url => fileName(url) === 'supabase-2.121.0.js')) {
    throw new Error('DSC: appscript, SDK of stylesheet ontbreekt in index');
  }
  return [...new Set(refs.map(url => url.href))];
}

async function fetchAndStore(cache, url) {
  const response = await timedFetch(new Request(url, { credentials: 'same-origin' }), 15000);
  if (!response.ok) throw new Error('DSC-cachebestand niet bereikbaar: ' + new URL(url).pathname);
  await cache.put(url, response.clone());
  return response;
}

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    const index = await timedFetch(new Request(APP_URL, { credentials: 'same-origin' }), 15000);
    if (!index.ok) throw new Error('DSC: index niet bereikbaar');
    const html = await index.clone().text();
    const core = versionedCoreFiles(html);

    // Activeer pas als index, appscript, lokale SDK en CSS beschikbaar zijn.
    await Promise.all(core.map(url => fetchAndStore(cache, url)));
    await cache.put(APP_URL, index.clone());
    await cache.put(new URL('index.html', APP_URL).href, index.clone());

    // PWA-info en originele logo: reservekopieën wanneer beschikbaar.
    const optional = [
      fetchAndStore(cache, new URL('manifest.json', APP_URL).href),
      fetchAndStore(cache, new URL('7695612B-289E-4BA7-A2F8-6120C481C2FC.PNG', APP_URL).href)
    ];
    await Promise.allSettled(optional);
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    // Verwijder uitsluitend oudere eigen caches, nooit andere appcaches.
    const keys = await caches.keys();
    await Promise.all(keys
      .filter(key => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME)
      .map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});

async function shellResponse(request, url) {
  const cache = await caches.open(CACHE_NAME);
  const name = fileName(url);
  const isDocument = request.mode === 'navigate' || name === '' || name === 'index.html';
  const key = isDocument ? APP_URL : url.href;
  const previous = await cache.match(key);
  let failedResponse = null;

  // Versiebeheerde scripts en CSS zijn direct beschikbaar. Een nieuwe versie
  // krijgt een nieuwe URL en wordt door de index vooraf opgeslagen.
  if (!isDocument && previous &&
      ((name === 'app.js' || name === 'style.css') && url.searchParams.has('v') ||
       name === 'supabase-2.121.0.js' || name.endsWith('.PNG') || name.endsWith('.png'))) return previous;

  try {
    const response = await timedFetch(request);
    if (response.ok) {
      // Sla geen login-/reset-/redirectquery's op in de cache.
      if (!isDocument || !url.search) {
        if (isDocument) {
          // Vernieuw de bewaarde index pas als bijbehorende versie van JS en CSS
          // al aanwezig is. Zo blijft de eerdere werkende shell intact.
          try {
            const html = await response.clone().text();
            const core = versionedCoreFiles(html);
            const missing = [];
            for (const asset of core) {
              if (!(await cache.match(asset))) missing.push(asset);
            }
            await Promise.all(missing.map(asset => fetchAndStore(cache, asset)));
            await saveResponse(cache, APP_URL, response);
            await saveResponse(cache, new URL('index.html', APP_URL).href, response);
          } catch (error) {
            // Toon bij een mislukte update liever de complete reserveversie dan
            // een nieuwe index waarvan de JavaScript-bestanden nog ontbreken.
            console.warn('DSC: reserveversie behouden:', error);
            if (previous) return previous;
          }
        } else {
          await saveResponse(cache, key, response);
        }
      }
      return response;
    }
    failedResponse = response;
  } catch (error) {
    console.warn('DSC: netwerk tijdelijk niet bereikbaar:', name);
  }
  return previous || (await cache.match(key)) || failedResponse || Response.error();
}

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);

  // Nooit Supabase-auth, API-verkeer of andere externe bestanden cachen.
  if (!isShellURL(url)) return;
  event.respondWith(shellResponse(request, url));
});

// Bestaande pushmeldingen ongewijzigd behouden.
self.addEventListener('push', event => {
  let title = 'DiegoSportCoach';
  let body = 'Er is een nieuwe melding van DiegoSportCoach.';
  let targetUrl = APP_URL;

  if (event.data) {
    try {
      const data = event.data.json();
      if (data && typeof data === 'object') {
        if (data.title) title = String(data.title);
        if (data.body) body = String(data.body);
        if (data.url) targetUrl = String(data.url);
      }
    } catch (jsonError) {
      try {
        const text = event.data.text();
        if (text) body = text;
      } catch (textError) {
        console.error('Pushbericht kon niet worden gelezen:', textError);
      }
    }
  }

  const options = {
    body,
    icon: APP_URL + 'icon-192.png',
    badge: APP_URL + 'icon-192.png',
    data: { url: targetUrl },
    tag: 'diegosportcoach-push',
    renotify: true
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  const targetUrl = event.notification.data?.url || APP_URL;
  event.waitUntil((async () => {
    const clientList = await self.clients.matchAll({
      type: 'window', includeUncontrolled: true
    });
    for (const client of clientList) {
      if (client.url.startsWith(APP_URL) && 'focus' in client) {
        if ('navigate' in client) await client.navigate(targetUrl);
        return client.focus();
      }
    }
    if (self.clients.openWindow) return self.clients.openWindow(targetUrl);
  })());
});
