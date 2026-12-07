const SHELL_CACHE = 'todo-shell-v18';
const RUNTIME_CACHE = 'todo-runtime-v1';
const APP_ASSETS = [
    './',
    './index.html',
    './trash.html',
    './completed.html',
    './collections.html',
    './collections.html?view=inbox',
    './style.css',
    './script.js',
    './trash.js',
    './completed.js',
    './collections.js',
    './task-storage.js',
    './bottom-nav.js',
    './service-worker-registration.js',
    './firebase-client.js',
    './manifest.webmanifest',
    './icon.png'
];
const CDN_ASSETS = [
    'https://cdn.jsdelivr.net/npm/chrono-node@2.8.0/+esm',
    'https://cdn.jsdelivr.net/npm/dayjs@1.11.13/+esm',
    'https://cdn.jsdelivr.net/npm/dayjs@1.11.13/plugin/quarterOfYear.js/+esm',
    'https://www.gstatic.com/firebasejs/10.14.1/firebase-app-compat.js',
    'https://www.gstatic.com/firebasejs/10.14.1/firebase-auth-compat.js',
    'https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore-compat.js'
];

self.addEventListener('install', event => {
    event.waitUntil((async () => {
        const shellCache = await caches.open(SHELL_CACHE);
        await Promise.all(APP_ASSETS.map(asset => shellCache.add(asset).catch(error => {
            console.warn('Could not cache app asset:', asset, error);
        })));

        const runtimeCache = await caches.open(RUNTIME_CACHE);
        await Promise.all(CDN_ASSETS.map(asset => runtimeCache.add(new Request(asset, { mode: 'cors' })).catch(error => {
            console.warn('Could not cache offline dependency:', asset, error);
        })));

        await self.skipWaiting();
    })());
});

self.addEventListener('activate', event => {
    event.waitUntil((async () => {
        const cacheNames = await caches.keys();
        await Promise.all(cacheNames
            .filter(name => name.startsWith('todo-') && ![SHELL_CACHE, RUNTIME_CACHE].includes(name))
            .map(name => caches.delete(name)));
        await self.clients.claim();
    })());
});

self.addEventListener('fetch', event => {
    const request = event.request;
    if (request.method !== 'GET') return;

    const requestUrl = new URL(request.url);
    if (request.mode === 'navigate') {
        event.respondWith(fetch(request).then(response => {
            const responseCopy = response.clone();
            caches.open(SHELL_CACHE).then(cache => cache.put(request, responseCopy));
            return response;
        }).catch(async () => {
            const pathname = new URL(request.url).pathname;
            const pageName = pathname.endsWith('/collections.html')
                ? './collections.html'
                : pathname.endsWith('/completed.html')
                    ? './completed.html'
                    : pathname.endsWith('/trash.html')
                        ? './trash.html'
                        : './index.html';
            const cachedPage = await caches.match(request, { ignoreSearch: true })
                || await caches.match(pageName);
            return cachedPage;
        }));
        return;
    }

    const isLocalAsset = requestUrl.origin === self.location.origin;
    const isCdnAsset = requestUrl.hostname === 'cdn.jsdelivr.net' || requestUrl.hostname === 'www.gstatic.com';
    if (isLocalAsset) {
        event.respondWith((async () => {
            try {
                const response = await fetch(request);
                if (response.ok || response.type === 'opaque') {
                    try {
                        const shellCache = await caches.open(SHELL_CACHE);
                        await shellCache.put(request, response.clone());
                    } catch (error) {
                        console.warn('Could not update cached app asset:', request.url, error);
                    }
                }
                return response;
            } catch (error) {
                const cached = await caches.match(request);
                if (cached) return cached;
                throw error;
            }
        })());
        return;
    }

    if (!isCdnAsset) return;

    event.respondWith(caches.match(request).then(cached => {
        if (cached) return cached;
        return fetch(request).then(response => {
            if (response.ok || response.type === 'opaque') {
                caches.open(RUNTIME_CACHE).then(cache => cache.put(request, response.clone()));
            }
            return response;
        });
    }));
});