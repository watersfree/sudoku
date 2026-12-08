import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const distDir = fileURLToPath(new URL('../dist/', import.meta.url));

function normalizeBasePath(raw) {
  const trimmed = (raw || '/').trim();
  if (!trimmed || trimmed === '/') return '/';
  const withLeading = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
  return withLeading.endsWith('/') ? withLeading : `${withLeading}/`;
}

const basePath = normalizeBasePath(process.env.VITE_BASE_PATH);

function prefixPath(pathValue) {
  if (typeof pathValue !== 'string' || !pathValue.startsWith('/')) return pathValue;
  if (basePath === '/') return pathValue;
  if (pathValue === '/') return basePath;
  if (pathValue.startsWith('/?')) return `${basePath}${pathValue.slice(1)}`;
  return `${basePath}${pathValue.slice(1)}`;
}

// Rewrite dist/manifest.webmanifest paths for subpath deployments (e.g. GitHub Pages /sudoku/).
const distManifestPath = join(distDir, 'manifest.webmanifest');
if (basePath !== '/' && existsSync(distManifestPath)) {
  const manifest = JSON.parse(readFileSync(distManifestPath, 'utf8'));
  manifest.id = prefixPath(manifest.id);
  manifest.start_url = prefixPath(manifest.start_url);
  manifest.scope = prefixPath(manifest.scope);
  if (Array.isArray(manifest.icons)) {
    manifest.icons = manifest.icons.map(icon => ({
      ...icon,
      src: prefixPath(icon.src),
    }));
  }
  if (Array.isArray(manifest.shortcuts)) {
    manifest.shortcuts = manifest.shortcuts.map(shortcut => ({
      ...shortcut,
      url: prefixPath(shortcut.url),
      ...(Array.isArray(shortcut.icons)
        ? {
            icons: shortcut.icons.map(icon => ({
              ...icon,
              src: prefixPath(icon.src),
            })),
          }
        : {}),
    }));
  }
  writeFileSync(distManifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
}

function listFiles(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const fullPath = join(directory, entry.name);
    return entry.isDirectory() ? listFiles(fullPath) : [fullPath];
  });
}

const SHARD_REL_PATTERN = /^assets\/(gentle|easy|medium|hard|diabolical|extreme)_\d+-[^/]+\.js$/;
const EXCLUDED_REL_ASSETS = new Set([
  'sw.js',
  'manifest.json',
  'sudoku-icon-512.png',
  'favicon.png',
]);

const files = listFiles(distDir)
  .filter(file => {
    const relPath = relative(distDir, file).split(sep).join('/');
    return !EXCLUDED_REL_ASSETS.has(relPath);
  })
  .sort();

const shellFiles = [];
const shellAssets = [];
const shardAssets = [];

for (const file of files) {
  const relPath = relative(distDir, file).split(sep).join('/');
  const assetPath = `${basePath}${relPath}`;
  if (SHARD_REL_PATTERN.test(relPath)) {
    shardAssets.push(assetPath);
  } else {
    shellFiles.push(file);
    shellAssets.push(assetPath);
  }
}

const digest = createHash('sha256');
digest.update(basePath);
for (const file of shellFiles) {
  digest.update(relative(distDir, file));
  digest.update(readFileSync(file));
}
const shellCacheName = `classic-sudoku-shell-${digest.digest('hex').slice(0, 12)}`;

const source = `const BASE_PATH = ${JSON.stringify(basePath)};
const INDEX_HTML_PATH = BASE_PATH + 'index.html';
const SW_PATH = BASE_PATH + 'sw.js';
const ASSETS_PREFIX = BASE_PATH + 'assets/';
const LEGACY_CACHE_PREFIX = 'classic-sudoku-';
const SHELL_CACHE_PREFIX = 'classic-sudoku-shell-';
const SHELL_CACHE_NAME = ${JSON.stringify(shellCacheName)};
const SHARDS_CACHE_NAME = 'classic-sudoku-shards-v1';
const RETAINED_PREVIOUS_SHELL_CACHES = 1;
const SHELL_PRECACHE = ${JSON.stringify([basePath, ...shellAssets], null, 2)};
const SHARD_ASSETS = ${JSON.stringify(shardAssets, null, 2)};
const SHARD_ASSET_SET = new Set(SHARD_ASSETS);

async function warmShardCache() {
  const shardsCache = await caches.open(SHARDS_CACHE_NAME);
  const existingKeys = await shardsCache.keys();
  const cachedPaths = new Set(existingKeys.map(req => new URL(req.url).pathname));
  const missing = SHARD_ASSETS.filter(asset => !cachedPaths.has(asset));
  const concurrency = 4;
  let cursor = 0;

  async function worker() {
    while (cursor < missing.length) {
      const asset = missing[cursor++];
      try {
        const response = await fetch(asset, { cache: 'default' });
        if (response.ok && response.type === 'basic') {
          await shardsCache.put(asset, response);
        }
      } catch {
        // Tolerate individual shard fetch failures; runtime fetch caches on demand.
      }
    }
  }

  await Promise.all(Array.from({ length: Math.min(concurrency, missing.length) }, () => worker()));
}

async function pruneStaleShards() {
  const shardsCache = await caches.open(SHARDS_CACHE_NAME);
  const keys = await shardsCache.keys();
  await Promise.all(
    keys
      .filter(req => !SHARD_ASSET_SET.has(new URL(req.url).pathname))
      .map(req => shardsCache.delete(req)),
  );
}

self.addEventListener('install', event => {
  event.waitUntil(
    caches
      .open(SHELL_CACHE_NAME)
      .then(cache => cache.addAll(SHELL_PRECACHE))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => {
        const previousShellCaches = keys
          .filter(key => key.startsWith(SHELL_CACHE_PREFIX) && key !== SHELL_CACHE_NAME);
        const obsoleteShellCaches = previousShellCaches.slice(
          0,
          Math.max(0, previousShellCaches.length - RETAINED_PREVIOUS_SHELL_CACHES),
        );
        const legacyCaches = keys.filter(
          key =>
            key.startsWith(LEGACY_CACHE_PREFIX) &&
            !key.startsWith(SHELL_CACHE_PREFIX) &&
            key !== SHARDS_CACHE_NAME,
        );
        return Promise.all([...obsoleteShellCaches, ...legacyCaches].map(key => caches.delete(key)));
      })
      .then(() => pruneStaleShards())
      .then(() => self.clients.claim())
      .then(() => {
        // Non-blocking background shard warming keeps install/activate resilient on slow links.
        void warmShardCache();
      }),
  );
});

self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname === SW_PATH) return;

  if (event.request.mode === 'navigate') {
    event.respondWith((async () => {
      const shellCache = await caches.open(SHELL_CACHE_NAME);
      try {
        const networkResponse = await fetch(event.request);
        if (networkResponse.ok && networkResponse.type === 'basic') {
          await shellCache.put(INDEX_HTML_PATH, networkResponse.clone());
        }
        return networkResponse;
      } catch (error) {
        const fallback =
          (await shellCache.match(INDEX_HTML_PATH, { ignoreSearch: true, ignoreVary: true })) ||
          (await shellCache.match(BASE_PATH, { ignoreSearch: true, ignoreVary: true }));
        if (fallback) return fallback;
        throw error;
      }
    })());
    return;
  }

  if (SHARD_ASSET_SET.has(url.pathname)) {
    event.respondWith((async () => {
      const shardsCache = await caches.open(SHARDS_CACHE_NAME);
      const cached = await shardsCache.match(url.pathname, { ignoreVary: true });
      if (cached) return cached;
      const response = await fetch(event.request);
      if (response.ok && response.type === 'basic') {
        await shardsCache.put(url.pathname, response.clone());
      }
      return response;
    })());
    return;
  }

  event.respondWith((async () => {
    const shellCache = await caches.open(SHELL_CACHE_NAME);
    const cached = await shellCache.match(event.request, { ignoreVary: true });
    if (cached) return cached;

    // Only allow retained prior shell caches to satisfy content-hashed assets chunks for open tabs.
    if (url.pathname.startsWith(ASSETS_PREFIX)) {
      const previousChunk = await caches.match(event.request, { ignoreVary: true });
      if (previousChunk) return previousChunk;
    }

    const response = await fetch(event.request);
    if (response.ok && response.type === 'basic') {
      await shellCache.put(event.request, response.clone());
    }
    return response;
  })());
});
`;

writeFileSync(new URL('../dist/sw.js', import.meta.url), source, 'utf8');
console.log(
  `Generated offline cache ${shellCacheName} for base "${basePath}" (${shellAssets.length} shell files, ${shardAssets.length} persistent shards).`,
);
