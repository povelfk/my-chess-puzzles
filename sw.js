// Everything the app needs is stored on install, so it runs with no connection.
// scripts/stamp.mjs sets the version. Run it after any change, so browsers fetch a new copy.
const VERSION = '0f615f9f7c1a';
const CACHE = `puzzles-${VERSION}`;
const FILES = [
  './',
  'manifest.webmanifest',
  'css/app.css',
  'js/app.js',
  'js/play.js',
  'js/store.js',
  'js/browser-engine.js',
  'js/sync.js',
  'js/core/engine.js',
  'js/core/generator.js',
  'js/core/themes.js',
  'js/core/chesscom.js',
  'vendor/chess.js',
  'vendor/chessground/chessground.min.js',
  'vendor/chessground/chessground.base.css',
  'vendor/chessground/chessground.cburnett.css',
  'vendor/stockfish/stockfish-19-lite-single.js',
  'vendor/stockfish/stockfish-19-lite-single.wasm',
  'icons/icon.svg',
  'icons/icon-180.png',
  'icons/icon-192.png',
  'data/puzzles.json',
];

self.addEventListener('install', e => {
  e.waitUntil(
    caches
      .open(CACHE)
      .then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' }))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches
      .keys()
      .then(keys => Promise.all(keys.filter(k => k.startsWith('puzzles-') && k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  e.respondWith(caches.match(e.request, { ignoreSearch: true, cacheName: CACHE }).then(hit => hit || fetch(e.request)));
});
