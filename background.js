if (typeof importScripts === 'function') {
  importScripts('shared/runtime.js', 'shared/i18n.js', 'shared/local-config.js', 'shared/settings.js', 'shared/zip-store.js', 'shared/mp4-audio.js');
}

// The queue is deliberately self-contained: service workers can stop at any time,
// so the storage copy is always the source of truth.
const EXT = DownloaderKit.runtime.getApi();
const TASKS_KEY = 'instagram-dl-tasks-v1';
const HISTORY_KEY = 'instagram-dl-history-v1';
const SETTINGS_KEY = 'instagram-dl-settings-v1';
const ACTIVE = new Set(['resolving', 'waiting', 'downloading', 'paused']);
const FINISHED = new Set(['completed', 'failed', 'cancelled']);
let stateWork = Promise.resolve();
let scheduling = false;
let scheduleQueued = false;
function withState(task) {
  const next = stateWork.then(task, task);
  stateWork = next.catch(() => {});
  return next;
}
function serial(task) {
  return withState(task);
}
const pageInfoByTab = new Map();
const requestedFilenames = new Map();
const speedSamples = new Map();
const progressPatches = new Map();
let progressPersistTimer = 0;
let progressPersistQueued = false;
const PAGE_INFO_TTL_MS = 5 * 60 * 1000;
const PROGRESS_PERSIST_MS = 900;

function prunePageInfoByTab(nowMs = Date.now()) {
  for (const [tabId, entry] of pageInfoByTab) {
    if (!entry || nowMs - Number(entry.at || 0) > PAGE_INFO_TTL_MS) pageInfoByTab.delete(tabId);
  }
}

function touchSpeed(task, bytesReceived) {
  if (!task?.id) return;
  const at = Date.now();
  const bytes = Math.max(0, Number(bytesReceived) || 0);
  const prev = speedSamples.get(task.id);
  if (prev && at > prev.at) {
    const delta = bytes - prev.bytes;
    if (delta >= 0) task.speedBps = Math.round((delta * 1000) / (at - prev.at));
  }
  speedSamples.set(task.id, { at, bytes });
}

function clearSpeed(taskId) {
  if (taskId) speedSamples.delete(taskId);
}

function progressPatchKey(task) {
  return String(task?.id || '') + '\0' + String(task?.attemptId || '');
}

function rememberProgressPatch(task) {
  if (!task?.id) return;
  progressPatches.set(progressPatchKey(task), {
    id: task.id,
    attemptId: task.attemptId || '',
    bytesReceived: Number(task.bytesReceived) || 0,
    totalBytes: Number(task.totalBytes) || 0,
    progress: Number(task.progress) || 0,
    speedBps: Number(task.speedBps) || 0,
    updatedAt: Number(task.updatedAt) || now()
  });
}

function applyProgressPatches(tasks) {
  if (!Array.isArray(tasks) || !progressPatches.size) return tasks;
  for (const [key, patch] of progressPatches) {
    const task = tasks.find((item) => item.id === patch.id
      && (!patch.attemptId || item.attemptId === patch.attemptId));
    if (!task || FINISHED.has(task.status)) {
      progressPatches.delete(key);
      continue;
    }
    Object.assign(task, {
      bytesReceived: patch.bytesReceived,
      totalBytes: patch.totalBytes,
      progress: patch.progress,
      speedBps: patch.speedBps,
      updatedAt: patch.updatedAt
    });
  }
  return tasks;
}

function flushProgressPatches(tasks) {
  applyProgressPatches(tasks);
  progressPatches.clear();
  return tasks;
}

function scheduleProgressPersist() {
  progressPersistQueued = true;
  if (progressPersistTimer) return;
  progressPersistTimer = setTimeout(() => {
    progressPersistTimer = 0;
    if (!progressPersistQueued) return;
    progressPersistQueued = false;
    serial(async () => {
      if (!progressPatches.size) return;
      const state = await stored();
      flushProgressPatches(state.tasks);
      await save({ tasks: state.tasks });
    }).catch(() => {});
  }, PROGRESS_PERSIST_MS);
}

if (EXT.tabs?.onRemoved) {
  EXT.tabs.onRemoved.addListener((tabId) => {
    pageInfoByTab.delete(tabId);
  });
}
function downloadRequestUrl(value) {
  const url = new URL(value);
  url.hash = `instagram-dl-${crypto.randomUUID()}`;
  return url.href;
}
function rememberRequestedFilename(url, filename) {
  const cutoff = Date.now() - 60000;
  for (const [key, entry] of requestedFilenames) if (entry.at < cutoff) requestedFilenames.delete(key);
  requestedFilenames.set(url, { filename, at: Date.now() });
}
function sameDownloadResource(a, b) {
  try { const url = new URL(a); url.hash = ''; return url.href === String(b || '').replace(/#.*/, ''); } catch (_) { return String(a || '').replace(/#.*/, '') === String(b || '').replace(/#.*/, ''); }
}

// Preserve the configured filename when the browser receives a CDN suggestion.
EXT.downloads.onDeterminingFilename?.addListener((item, suggest) => {
  if (item.byExtensionId && item.byExtensionId !== EXT.runtime.id) { suggest(); return; }
  const pendingUrl = requestedFilenames.has(item.url) ? item.url : item.finalUrl;
  const pending = requestedFilenames.get(pendingUrl);
  if (pending && Date.now() - pending.at < 60000) {
    requestedFilenames.delete(pendingUrl);
    suggest({ filename: pending.filename, conflictAction: 'uniquify' });
    return;
  }
  // Ordinary browser downloads have no extension owner. Only an exact match
  // to the unique request URL above can substitute for missing ownership.
  if (item.byExtensionId !== EXT.runtime.id) { suggest(); return; }
  stored().then((state) => {
    const task = state.tasks.find((task) => task.status === 'downloading' && task.downloadId === item.id);
    suggest(task ? { filename: safeFilename(task.filename, task), conflictAction: 'uniquify' } : undefined);
  }).catch(() => suggest());
  return true;
});

// IndexedDB belongs to the extension origin, independent of Instagram page storage.
let resourceDbPromise;
function resourceRecordId(scopeKey, shortcode) {
  return String(scopeKey || '') + '\0' + String(shortcode || '');
}
function resourceDb() {
  if (!resourceDbPromise) resourceDbPromise = new Promise((resolve, reject) => {
    const request = indexedDB.open('instagram-resource-cache', 2);
    request.onupgradeneeded = (event) => {
      const db = request.result;
      const names = db.objectStoreNames;
      const has = (name) => !!(names && typeof names.contains === 'function' && names.contains(name));
      if (!has('meta')) db.createObjectStore('meta');
      if (!has('posts_v2')) {
        const store = db.createObjectStore('posts_v2', { keyPath: 'id' });
        store.createIndex('savedAt', 'savedAt');
        store.createIndex('shortcode', 'shortcode');
      }
      const oldVersion = Number(event?.oldVersion) || 0;
      if (oldVersion >= 1 && oldVersion < 2 && has('posts')) {
        const tx = event.target.transaction;
        const oldStore = tx.objectStore('posts');
        const next = tx.objectStore('posts_v2');
        const cursorRequest = oldStore.openCursor();
        cursorRequest.onsuccess = () => {
          const cursor = cursorRequest.result;
          if (!cursor) return;
          const entry = cursor.value || {};
          const shortcode = String(entry.shortcode || entry.post?.shortcode || '');
          const scope = String(entry.scopeKey || entry.post?.scopeKey || 'unknown');
          if (shortcode) {
            next.put({
              id: resourceRecordId(scope, shortcode),
              shortcode,
              post: entry.post || null,
              bytes: Number(entry.bytes) || 0,
              savedAt: Number(entry.savedAt) || Date.now(),
              scopeKey: scope,
              legacy: scope === 'unknown'
            });
          }
          cursor.continue();
        };
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => { resourceDbPromise = null; reject(request.error); };
  });
  return resourceDbPromise;
}

let downloadIndexDbPromise;
function downloadIndexDb() {
  if (!downloadIndexDbPromise) downloadIndexDbPromise = new Promise((resolve, reject) => {
    const request = indexedDB.open('instagram-download-index', 1);
    request.onupgradeneeded = () => {
      const store = request.result.createObjectStore('entries', { keyPath: 'id' });
      store.createIndex('scopeKey', 'scopeKey');
      store.createIndex('mediaKey', 'mediaKey');
      store.createIndex('updatedAt', 'updatedAt');
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => { downloadIndexDbPromise = null; reject(request.error); };
  });
  return downloadIndexDbPromise;
}

function indexEntryId(scopeKey, mediaKey) {
  return String(scopeKey || '') + '\0' + String(mediaKey || '');
}

async function downloadIndexPut(entry) {
  const scopeKey = text(entry?.scopeKey, 80);
  const mediaKey = text(entry?.mediaKey || entry?.downloadKey, 220);
  if (!scopeKey || !mediaKey) return { ok: false };
  const db = await downloadIndexDb();
  const record = {
    id: indexEntryId(scopeKey, mediaKey),
    scopeKey,
    mediaKey,
    shortcode: text(entry?.shortcode, 80),
    postKey: text(entry?.postKey || entry?.shortcode || entry?.postId, 160),
    filename: text(entry?.filename, 260),
    firstCompletedAt: Number(entry?.firstCompletedAt) || now(),
    updatedAt: now()
  };
  return new Promise((resolve, reject) => {
    const tx = db.transaction('entries', 'readwrite');
    const store = tx.objectStore('entries');
    const existing = store.get(record.id);
    existing.onsuccess = () => {
      const prev = existing.result;
      if (prev?.firstCompletedAt) record.firstCompletedAt = prev.firstCompletedAt;
      store.put(record);
    };
    tx.oncomplete = () => resolve({ ok: true });
    tx.onerror = () => reject(tx.error);
  });
}

async function downloadIndexHas(keys, scopeKey) {
  const scope = text(scopeKey, 80);
  if (!scope) return { ok: true, keys: [], total: 0, checked: 0 };
  const wanted = [...new Set((Array.isArray(keys) ? keys : []).map((key) => text(key, 220)).filter(Boolean))];
  if (!wanted.length) return { ok: true, keys: [], total: 0, checked: 0 };
  const db = await downloadIndexDb();
  const found = [];
  const chunkSize = 500;
  for (let offset = 0; offset < wanted.length; offset += chunkSize) {
    const chunk = wanted.slice(offset, offset + chunkSize);
    const part = await new Promise((resolve, reject) => {
      const tx = db.transaction('entries', 'readonly');
      const store = tx.objectStore('entries');
      const hit = [];
      chunk.forEach((mediaKey) => {
        const request = store.get(indexEntryId(scope, mediaKey));
        request.onsuccess = () => { if (request.result) hit.push(mediaKey); };
      });
      tx.oncomplete = () => resolve(hit);
      tx.onerror = () => reject(tx.error);
    });
    found.push(...part);
  }
  return { ok: true, keys: found, total: wanted.length, checked: wanted.length };
}

async function downloadIndexReset(scopeKey) {
  const scope = text(scopeKey, 80);
  const db = await downloadIndexDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('entries', 'readwrite');
    const store = tx.objectStore('entries');
    let removed = 0;
    if (!scope) {
      const clear = store.clear();
      clear.onsuccess = () => { removed = -1; };
    } else {
      const request = store.index('scopeKey').openCursor(IDBKeyRange.only(scope));
      request.onsuccess = () => {
        const cursor = request.result;
        if (!cursor) return;
        removed += 1;
        cursor.delete();
        cursor.continue();
      };
    }
    tx.oncomplete = () => resolve({ ok: true, removed });
    tx.onerror = () => reject(tx.error);
  });
}

async function rememberCompletedIndex(task) {
  const scopeKey = text(task?.scopeKey, 80) || 'legacy';
  const mediaKey = text(task?.downloadKey, 220) || downloadKeyOf(task);
  if (!mediaKey) return;
  await downloadIndexPut({
    scopeKey,
    mediaKey,
    shortcode: task.shortcode,
    postKey: task.shortcode || task.postId,
    filename: task.filename
  }).catch(() => {});
}
async function clearResourceCache() {
  const db = await resourceDb();
  const names = ['meta', 'posts', 'posts_v2'].filter((name) => db.objectStoreNames.contains(name));
  return new Promise((resolve, reject) => {
    const tx = db.transaction(names, 'readwrite');
    tx.oncomplete = () => resolve({ ok: true, cleared: 'all' });
    tx.onabort = () => reject(tx.error || new Error('Resource cache clear aborted'));
    names.forEach((name) => tx.objectStore(name).clear());
  });
}

async function clearResourceCacheByScope(scopeKey) {
  const scope = String(scopeKey || '');
  if (!scope) return clearResourceCache();
  const db = await resourceDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(['posts_v2', 'meta'], 'readwrite');
    const store = tx.objectStore('posts_v2');
    const meta = tx.objectStore('meta');
    let removed = 0;
    let removedBytes = 0;
    const cursorRequest = store.openCursor();
    cursorRequest.onsuccess = () => {
      const cursor = cursorRequest.result;
      if (!cursor) {
        const totalsRequest = meta.get('totals');
        totalsRequest.onsuccess = () => {
          const totals = totalsRequest.result || { count: 0, bytes: 0 };
          totals.count = Math.max(0, Number(totals.count || 0) - removed);
          totals.bytes = Math.max(0, Number(totals.bytes || 0) - removedBytes);
          meta.put(totals, 'totals');
        };
        return;
      }
      const entry = cursor.value;
      if (String(entry?.scopeKey || entry?.post?.scopeKey || '') === scope) {
        removed += 1;
        removedBytes += Number(entry?.bytes) || 0;
        cursor.delete();
      }
      cursor.continue();
    };
    tx.oncomplete = () => resolve({ ok: true, cleared: 'scope', scopeKey: scope, removed });
    tx.onabort = () => reject(tx.error || new Error('Scoped resource cache clear aborted'));
  });
}
function scopedCachePost(entry, scopeKey) {
  if (!entry?.post) return null;
  const version = Number(entry.post.cacheVersion) || 0;
  if (version < 4) return null;
  if (!scopeKey || entry.post.scopeKey !== scopeKey) return null;
  if (Date.now() - entry.savedAt >= 30 * 86400000) return null;
  return entry.post;
}
async function resourceCacheRead(codes, scopeKey) {
  const db = await resourceDb();
  const scope = String(scopeKey || '');
  return new Promise((resolve, reject) => {
    const tx = db.transaction('posts_v2', 'readonly');
    const posts = [];
    if (!scope || scope === 'unknown' || scope === 'legacy') {
      tx.oncomplete = () => resolve({ ok: true, posts: [] });
      return;
    }
    [...new Set(codes)].slice(0, 2000).forEach((code) => {
      const request = tx.objectStore('posts_v2').get(resourceRecordId(scope, code));
      request.onsuccess = () => {
        const post = scopedCachePost(request.result, scope);
        if (post) posts.push(post);
      };
    });
    tx.oncomplete = () => resolve({ ok: true, posts });
    tx.onerror = () => reject(tx.error);
  });
}
async function resourceCacheWrite(post, scopeKey) {
  if (!/^[a-zA-Z0-9_-]{3,40}$/.test(post?.shortcode || '')) return { ok: false };
  const scope = String(scopeKey || post?.scopeKey || '');
  if (!scope || post?.scopeKey !== scope) return { ok: false };
  if (Number(post.cacheVersion) < 4) return { ok: false };
  const bytes = new TextEncoder().encode(JSON.stringify(post)).length;
  if (bytes > 256 * 1024) return { ok: false };
  const db = await resourceDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(['posts_v2', 'meta'], 'readwrite');
    const store = tx.objectStore('posts_v2');
    const meta = tx.objectStore('meta');
    const recordId = resourceRecordId(scope, post.shortcode);
    const oldRequest = store.get(recordId);
    oldRequest.onsuccess = () => {
      const existing = oldRequest.result;
      const existingScope = String(existing?.scopeKey || existing?.post?.scopeKey || '');
      // Do not let account B overwrite account A's shortcode row.
      if (existing && existingScope && existingScope !== scope) {
        try { tx.abort(); } catch (_) {}
        finish({ ok: false, errorCode: 'scope_conflict' });
        return;
      }
      const totalsRequest = meta.get('totals');
      totalsRequest.onsuccess = () => {
        const totals = totalsRequest.result || { count: 0, bytes: 0 };
        totals.count += existing ? 0 : 1;
        totals.bytes += bytes - (existing?.bytes || 0);
        store.put({ id: recordId, shortcode: post.shortcode, post, bytes, savedAt: Date.now(), scopeKey: scope });
        const cursorRequest = store.index('savedAt').openCursor();
        cursorRequest.onsuccess = () => {
          const cursor = cursorRequest.result;
          if (cursor && (totals.count > 10000 || totals.bytes > 64 * 1024 * 1024 || Date.now() - cursor.value.savedAt > 30 * 86400000)) {
            totals.count -= 1;
            totals.bytes -= cursor.value.bytes;
            cursor.delete();
            cursor.continue();
          } else meta.put(totals, 'totals');
        };
      };
    };
    let settled = false;
    const finish = (value) => { if (!settled) { settled = true; resolve(value); } };
    const fail = (error) => { if (!settled) { settled = true; reject(error); } };
    tx.oncomplete = () => finish({ ok: true });
    tx.onerror = () => fail(tx.error);
    tx.onabort = () => fail(tx.error || new Error('aborted'));
  });
}

function rememberPageInfo(tabId, url, info) {
  if (!Number.isInteger(tabId) || !info || typeof info !== 'object') return;
  prunePageInfoByTab();
  pageInfoByTab.set(tabId, { url: String(url || ''), info, at: Date.now() });
}

EXT.runtime.onMessage.addListener((message, sender, respond) => {
  if (message?.type === 'INSTAGRAM_DL_CACHE_READ' || message?.type === 'INSTAGRAM_DL_CACHE_WRITE' || message?.type === 'INSTAGRAM_DL_CACHE_CLEAR_SCOPE'
    || message?.type === 'INSTAGRAM_DL_PAGE_INFO' || message?.type === 'INSTAGRAM_DL_READ_PAGE_INFO'
    || message?.type === 'INSTAGRAM_DL_RESOLVE_POST_TAB') {
    if (!isTrustedSender(sender)) {
      respond({ ok: false, errorCode: 'untrusted_sender' });
      return false;
    }
  }
  if (message?.type === 'INSTAGRAM_DL_CACHE_READ' || message?.type === 'INSTAGRAM_DL_CACHE_WRITE' || message?.type === 'INSTAGRAM_DL_CACHE_CLEAR_SCOPE') {
    const operation = message.type === 'INSTAGRAM_DL_CACHE_READ'
      ? resourceCacheRead(Array.isArray(message.codes) ? message.codes : [], message.scopeKey)
      : message.type === 'INSTAGRAM_DL_CACHE_WRITE'
        ? resourceCacheWrite(message.post, message.scopeKey)
        : clearResourceCacheByScope(message.scopeKey);
    operation.then(respond, (error) => respond({ ok: false, error: String(error?.message || error) }));
    return true;
  }
  if (message?.type === 'INSTAGRAM_DL_PAGE_INFO') {
    rememberPageInfo(sender.tab?.id, message.url || sender.tab?.url, message.info);
    respond({ ok: true });
    return false;
  }
  if (message?.type === 'INSTAGRAM_DL_READ_PAGE_INFO') {
    const hit = pageInfoByTab.get(message.tabId);
    const fresh = Boolean(hit?.info) && Date.now() - Number(hit.at || 0) < 5 * 60 * 1000;
    respond(fresh ? { ok: true, info: hit.info, url: hit.url } : { ok: false });
    return false;
  }
  if (message?.type === 'INSTAGRAM_DL_RESOLVE_POST_TAB') {
    resolvePostInTab(message).then(respond, (error) => respond({ ok: false, error: String(error?.message || error) }));
    return true;
  }
  return undefined;
});

async function resolvePostInTab(message) {
  const kindRaw = text(message?.kind, 20);
  const shortcode = text(message?.shortcode, 80);
  const username = text(message?.username, 40);
  const storyId = text(message?.storyId, 80);
  const highlightId = text(message?.highlightId, 80);
  let url = '';
  let query = { type: 'INSTAGRAM_DL_GET_POST' };
  if (kindRaw === 'highlight') {
    if (!/^[a-zA-Z0-9_-]{1,64}$/.test(highlightId)) return { ok: false };
    url = 'https://www.instagram.com/stories/highlights/' + highlightId + '/';
    query = { type: 'INSTAGRAM_DL_GET_POST', kind: 'highlight', highlightId, storyId };
  } else if (kindRaw === 'story') {
    if (!/^[A-Za-z0-9._]{1,30}$/.test(username)) return { ok: false };
    url = 'https://www.instagram.com/stories/' + encodeURIComponent(username) + '/'
      + (storyId ? encodeURIComponent(storyId) + '/' : '');
    query = { type: 'INSTAGRAM_DL_GET_POST', kind: 'story', username, storyId };
  } else {
    if (!/^[a-zA-Z0-9_-]{3,40}$/.test(shortcode)) return { ok: false };
    const kind = kindRaw === 'reel' ? 'reel' : 'p';
    url = 'https://www.instagram.com/' + kind + '/' + shortcode + '/';
    query = { type: 'INSTAGRAM_DL_GET_POST', shortcode, kind };
  }
  if (!EXT.tabs?.create || !EXT.tabs?.sendMessage || !EXT.tabs?.remove) return { ok: false };
  const tabCall = (name, args) => {
    if (typeof browser !== 'undefined' && EXT === browser) return EXT.tabs[name](...args);
    return new Promise((resolve, reject) => EXT.tabs[name](...args, (value) => {
      const error = EXT.runtime.lastError;
      if (error) reject(new Error(error.message));
      else resolve(value);
    }));
  };
  const created = await tabCall('create', [{ url, active: false }]);
  if (!Number.isInteger(created?.id)) return { ok: false };
  try {
    const deadline = Date.now() + 15000;
    while (Date.now() < deadline) {
      const result = await tabCall('sendMessage', [created.id, query]).catch(() => null);
      const post = result?.post;
      const hasResource = !post?.isPartial && post?.media?.length && (!post.expectedMediaCount || post.media.length >= post.expectedMediaCount) && post.media.every((media) => {
        const candidates = media.type === 'video' ? media.videoCandidates : media.imageCandidates;
        return (candidates || []).some((candidate) => allowedMediaUrl(candidate.url));
      });
      if (!hasResource) {
        await new Promise((resolve) => setTimeout(resolve, 450));
        continue;
      }
      if (query.shortcode) {
        if (post?.shortcode === query.shortcode) return { ok: true, post };
      } else if (query.kind === 'story') {
        const userOk = !query.username || String(post?.author?.username || '').toLowerCase() === query.username.toLowerCase();
        const idOk = !query.storyId || String(post?.id || '') === query.storyId
          || String(post?.shortcode || '') === query.storyId
          || (post?.media || []).some((item) => String(item?.id || '') === query.storyId);
        if (userOk && idOk) return { ok: true, post };
      } else if (query.kind === 'highlight') {
        const idOk = !query.highlightId || String(post?.highlightId || '') === query.highlightId
          || String(post?.id || '') === query.highlightId
          || (post?.media || []).some((item) => String(item?.id || '') === query.highlightId || String(item?.id || '') === query.storyId);
        if (idOk) return { ok: true, post };
      }
      await new Promise((resolve) => setTimeout(resolve, 450));
    }
    return { ok: false };
  } finally {
    await tabCall('remove', [created.id]).catch(() => {});
  }
}

function requestSchedule() {
  if (scheduleQueued) return;
  scheduleQueued = true;
  Promise.resolve().then(async () => {
    scheduleQueued = false;
    try { await schedule(); } catch (_) {}
  });
}

function now() { return Date.now(); }

async function t(key, values) {
  await DownloaderKit.i18n.ready;
  return DownloaderKit.i18n.t(key, values);
}

function text(value, limit) {
  return String(value || '').trim().slice(0, limit || 500);
}

function fileExtension(task) {
  if (task?.format === 'json' || task?.format === 'txt' || task?.format === 'm4a' || task?.format === 'zip') return task.format;
  if (task?.type === 'audio' || task?.format === 'm4a') return 'm4a';
  if (task?.type === 'zip' || task?.format === 'zip') return 'zip';
  const fallback = task?.type === 'image' || task?.type === 'cover' ? 'jpg' : 'mp4';
  const raw = String(task?.format || fallback).toLowerCase();
  return /^[a-z0-9]{1,8}$/.test(raw) ? raw : fallback;
}

function withExtension(name, ext) {
  const match = String(name || '').match(/\.([a-z0-9]{1,8})$/i);
  const fileExt = match ? match[1].toLowerCase() : ext;
  const base = (match ? String(name).slice(0, -match[0].length) : String(name || '')).replace(/[. ]+$/g, '');
  const room = Math.max(1, 180 - fileExt.length - 1);
  return (base.slice(0, room) || 'instagram') + '.' + fileExt;
}

function isReservedPathName(value) {
  const stem = String(value || '').replace(/\.[^.]+$/i, '');
  return /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(String(value || ''))
    || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(stem);
}

function sanitizePathSegment(value) {
  const clean = String(value || '').replace(/[:*?"<>|\x00-\x1f]/g, '_').replace(/\s+/g, ' ').trim().replace(/[. ]+$/g, '');
  if (!clean || clean === '.' || clean === '..') return '';
  if (isReservedPathName(clean)) return '_' + clean;
  return clean;
}

function safeFilename(value, task) {
  const ext = fileExtension(task);
  const fallback = `${text(task?.author || task?.creatorId, 80) || 'instagram'}-${text(task?.postId || task?.videoId, 120) || 'download'}.${ext}`;
  const raw = text(value, 500);
  if (!raw) return fallback;
  if (/^[\\/]/.test(raw) || /^[a-zA-Z]:/.test(raw) || /(^|[\\/])\.\.([\\/]|$)/.test(raw)) return fallback;
  const parts = raw.split(/[\\/]/).map((part) => sanitizePathSegment(part)).filter(Boolean);
  if (!parts.length) return fallback;
  let filePart = withExtension(parts.pop(), ext);
  // Keep relative directories; shorten the leaf (then parent segments) before flattening.
  while (parts.length && (parts.join('/').length + 1 + filePart.length) > 240) {
    const last = parts[parts.length - 1];
    if (last.length > 12) parts[parts.length - 1] = last.slice(0, Math.max(8, last.length - 8));
    else parts.pop();
  }
  if (filePart.length > 180) filePart = withExtension(filePart.slice(0, 160), ext);
  const dir = parts.join('/');
  const full = dir ? (dir + '/' + filePart) : filePart;
  return full.length > 240 ? filePart : full;
}

function allowedMediaUrl(value) {
  try {
    const url = new URL(String(value || ''));
    if (url.protocol !== 'https:') return false;
    const host = url.hostname.toLowerCase();
    if (host === 'instagram.com' || host === 'www.instagram.com') return false;
    return /(^|\.)(cdninstagram\.com|fbcdn\.net|instagram\.com)$/i.test(host);
  } catch (_) {
    return false;
  }
}

function looksLikeHtmlDump(item) {
  const filename = String(item?.filename || '');
  const mime = String(item?.mime || '');
  return /\.(?:html?|json|xml|txt)$/i.test(filename) || /^(?:text\/|application\/(?:json|xml))/i.test(mime);
}

function invalidCompletedMedia(task, item) {
  if (!item || item.exists === false) return true;
  if (task?.type === 'meta') return false;
  if (looksLikeHtmlDump(item)) return true;
  const minBytes = task.type === 'zip' || task.type === 'audio' ? 32 : (task.type === 'image' || task.type === 'cover' ? 256 : 1024);
  return Math.max(Number(item.bytesReceived) || 0, Number(item.totalBytes) || 0) < minBytes;
}

function isTrackedLocal(task) {
  return task?.localFile === true || String(task?.url || '').includes('/tracked-file');
}

function probeResult(ok, kind, status) {
  return { ok: ok === true, kind: kind || (ok ? 'success' : 'unknown'), status: Number(status) || 0 };
}

async function probeMediaAddress(task) {
  if (!task.validateMedia || task.type !== 'video' || typeof fetch !== 'function') return probeResult(true, 'success');
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), 10000) : null;
  try {
    const response = await fetch(task.url, {
      method: 'GET', headers: { Range: 'bytes=0-31' }, credentials: 'include', cache: 'no-store',
      ...(controller ? { signal: controller.signal } : {})
    });
    const status = Number(response.status) || 0;
    if (status === 401) return probeResult(false, 'login_required', status);
    if (status === 403) return probeResult(false, 'access_denied', status);
    if (status === 429) return probeResult(false, 'rate_limited', status);
    if (status === 404 || status === 410) return probeResult(false, 'expired', status);
    if (!response.ok) {
      if (status >= 500) return probeResult(false, 'network', status);
      return probeResult(false, 'access_denied', status);
    }
    const contentType = response.headers?.get('content-type') || '';
    if (/^(?:text\/|application\/(?:json|xml))/i.test(contentType)) {
      return probeResult(false, 'invalid_media', status);
    }
    let bytes;
    if (response.body?.getReader) {
      const reader = response.body.getReader();
      const parts = [];
      let length = 0;
      try {
        while (length < 12) {
          const part = await reader.read();
          if (part.done) break;
          parts.push(part.value);
          length += part.value.length;
        }
        bytes = new Uint8Array(length);
        let offset = 0;
        for (const part of parts) { bytes.set(part, offset); offset += part.length; }
      } finally { await reader.cancel().catch(() => {}); }
    } else {
      bytes = new Uint8Array(await response.arrayBuffer());
    }
    if (!bytes || bytes.length < 12 || String.fromCharCode(...bytes.slice(4, 8)) !== 'ftyp') {
      return probeResult(false, 'invalid_media', status);
    }
    return probeResult(true, 'success', status);
  } catch (error) {
    const message = String(error?.message || error || '');
    debugLog('下载地址预检失败', message);
    if (/abort/i.test(message)) return probeResult(false, 'network', 0);
    return probeResult(false, 'network', 0);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function stored() {
  const data = await DownloaderKit.runtime.storageGet([TASKS_KEY, HISTORY_KEY, SETTINGS_KEY], EXT);
  return {
    tasks: applyProgressPatches(Array.isArray(data?.[TASKS_KEY]) ? data[TASKS_KEY] : []),
    history: Array.isArray(data?.[HISTORY_KEY]) ? data[HISTORY_KEY] : [],
    settings: data?.[SETTINGS_KEY] && typeof data[SETTINGS_KEY] === 'object' ? data[SETTINGS_KEY] : {}
  };
}

async function save(values) {
  const update = {};
  if (values.tasks) {
    flushProgressPatches(values.tasks);
    const terminal = values.tasks.filter(task => FINISHED.has(task.status))
      .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    const keep = new Set(terminal.slice(0, 500));
    update[TASKS_KEY] = values.tasks.filter(task => !FINISHED.has(task.status) || keep.has(task));
  }
  if (values.history) update[HISTORY_KEY] = values.history;
  await DownloaderKit.runtime.storageSet(update, EXT);
}

function notify(kind = 'tasks') {
  // No receiver is normal while the popup and content scripts are closed.
  try { Promise.resolve(EXT.runtime.sendMessage({ type: 'INSTAGRAM_DL_TASKS_CHANGED', kind })).catch(() => {}); } catch (_) {}
}

function nativeOutcome(item, delta) {
  if (item?.state === 'complete' || delta?.state?.current === 'complete') return 'complete';
  if (item?.state === 'interrupted' || delta?.state?.current === 'interrupted') return 'interrupted';
  return '';
}

function ownedDownload(item) {
  // Firefox may omit byExtensionId. The download ID is already bound to one
  // of our persisted tasks; only reject an explicit different extension ID.
  return !!item && (!item.byExtensionId || item.byExtensionId === EXT.runtime.id);
}

async function syncActiveDownloads(state) {
  let terminal = false;
  for (const task of state.tasks) {
    if (!ACTIVE.has(task.status) || !Number.isInteger(task.downloadId)) continue;
    const item = (await DownloaderKit.runtime.invoke(EXT.downloads.search, EXT.downloads, [{ id: task.downloadId }]).catch(() => []))[0];
    if (!ownedDownload(item)) continue;
    const outcome = nativeOutcome(item, null);
    // Terminal native state wins over a stale paused flag (FIX-013).
    if (outcome === 'complete' && !invalidCompletedMedia(task, item)) {
      task.status = 'completed';
      task.progress = 100;
      task.bytesReceived = item.bytesReceived || task.bytesReceived || 0;
      task.totalBytes = item.totalBytes || task.totalBytes || 0;
      task.actualFilename = item.filename || task.actualFilename || task.filename || '';
      task.updatedAt = now();
      state.history = appendHistory(state.history, task, 'completed');
      await rememberCompletedIndex(task);
      await maybeEnqueueMetadata(state, task);
      terminal = true;
      continue;
    }
    if ((outcome === 'interrupted' || (outcome === 'complete' && invalidCompletedMedia(task, item))) && task.status !== 'paused') {
      const result = await recoverFromNativeFailure(task, item, { invalidMedia: outcome === 'complete' });
      if (result.failed) state.history = appendHistory(state.history, task, 'failed', task.error);
      if (task.type === 'meta' && (task.status === 'failed' || task.status === 'cancelled')) releaseMetadataWait(state, task);
      terminal = result.terminal || terminal;
      continue;
    }
    if (item.paused || task.status === 'paused') {
      task.status = 'paused';
      continue;
    }
    if (!outcome && task.status !== 'downloading') continue;
    task.bytesReceived = item.bytesReceived || 0;
    task.totalBytes = item.totalBytes || 0;
    task.progress = task.totalBytes > 0 ? Math.min(100, Math.round(task.bytesReceived * 100 / task.totalBytes)) : (task.progress || 0);
  }
  return terminal;
}

function historyEntry(task, status, error) {
  return {
    id: task.id,
    attemptId: task.attemptId || '',
    downloadId: task.downloadId || null,
    postId: task.postId || task.videoId || '',
    shortcode: task.shortcode || '',
    mediaId: task.mediaId || '',
    index: Number(task.index) || 1,
    totalCount: Number(task.totalCount) || 1,
    mediaType: task.mediaType || task.type || '',
    videoId: task.videoId || task.postId || '',
    creatorId: task.creatorId || '',
    author: task.author || '',
    title: task.title || '',
    publishTime: task.publishTime || '',
    pageUrl: task.pageUrl || '',
    coverUrl: task.coverUrl || '',
    type: task.type,
    format: task.format || '',
    quality: task.quality || '',
    width: Number(task.width) || 0,
    height: Number(task.height) || 0,
    filename: task.actualFilename || task.filename || '',
    actualFilename: task.actualFilename || '',
    downloadKey: task.downloadKey || '',
    scopeKey: task.scopeKey || '',
    batchId: task.batchId || '',
    clientRequestId: task.clientRequestId || '',
    bytesReceived: Number(task.bytesReceived) || 0,
    failureKind: task.failureKind || '',
    failureCode: task.failureCode || '',
    status,
    error: error || '',
    time: now(),
    downloadedAt: status === 'completed' ? now() : 0
  };
}

function appendHistory(history, task, status, error) {
  if (task.recordHistory === false) return history;
  const attemptId = task.attemptId || '';
  if (attemptId && history.some((item) => item.attemptId === attemptId && item.status === status)) return history;
  if (!attemptId && history.some((item) => item.id === task.id && item.status === status && !item.attemptId)) return history;
  history.unshift(historyEntry(task, status, error));
  return history.slice(0, 4000);
}

function canTransition(task, action) {
  const status = task?.status || '';
  if (action === 'pause') return ['downloading', 'waiting', 'resolving'].includes(status);
  if (action === 'resume') return status === 'paused';
  if (action === 'cancel') return !FINISHED.has(status);
  if (action === 'retry') return ['failed', 'cancelled'].includes(status);
  if (action === 'prioritize') return status === 'waiting';
  if (action === 'resolve') return ['resolving', 'paused', 'waiting', 'failed'].includes(status);
  return false;
}

function cap(settings) {
  const n = Number(settings?.maxConcurrentDownloads);
  return n === 2 || n === 3 ? n : 1;
}

function migrateTaskQueues(tasks) {
  const missing = (Array.isArray(tasks) ? tasks : []).filter((task) => task.queue !== 'current' && task.queue !== 'creator');
  if (!missing.length) return false;
  missing.forEach((task) => { task.queue = task.queue === 'video' ? 'current' : (task.queue || 'current'); });
  return true;
}

function downloadKeyOf(input) {
  const postId = text(input?.postId || input?.videoId, 160);
  const mediaType = text(input?.mediaType || input?.type, 20) || 'image';
  const mediaId = text(input?.mediaId, 160);
  const variant = text(input?.outputVariant, 20);
  const base = mediaId
    ? [postId, mediaId, mediaType].join(':')
    : [postId, String(Number(input?.index) || 1), mediaType].join(':');
  return variant && variant !== 'original' ? base + ':' + variant : base;
}

function sameMediaItem(left, right) {
  if (!left || !right) return false;
  const leftScope = String(left.scopeKey || '');
  const rightScope = String(right.scopeKey || '');
  if (leftScope && rightScope && leftScope !== rightScope) return false;
  if ((leftScope.startsWith('ig:') && !rightScope.startsWith('ig:')) || (rightScope.startsWith('ig:') && !leftScope.startsWith('ig:'))) return false;
  if (left.downloadKey && right.downloadKey) return left.downloadKey === right.downloadKey;
  return downloadKeyOf(left) === downloadKeyOf(right);
}

function isTrustedSender(sender) {
  if (!sender) return false;
  if (sender.id && sender.id !== EXT.runtime.id) return false;
  const url = String(sender.url || sender.origin || '');
  try {
    let extensionRoot = '';
    try { extensionRoot = String(EXT.runtime.getURL?.('') || '').replace(/\/+$/, ''); } catch (_) { extensionRoot = ''; }
    if (url) {
      const normalized = url.replace(/\/+$/, '');
      if (extensionRoot && (normalized === extensionRoot || normalized.startsWith(extensionRoot + '/'))) return true;
      if (/^chrome-extension:|^moz-extension:/i.test(url) && sender.id === EXT.runtime.id) return true;
      const host = new URL(url).hostname.toLowerCase();
      if (host === 'instagram.com' || host.endsWith('.instagram.com')) return true;
    }
    // Extension pages may omit url in some browsers; require matching extension id then.
    if (sender.id === EXT.runtime.id && (!url || /^chrome-extension:|^moz-extension:/i.test(url))) return true;
    return false;
  } catch (_) {
    return false;
  }
}

function normalizeTask(input) {
  const type = ['video', 'image', 'cover', 'audio', 'zip', 'meta'].includes(input?.type) ? input.type : (input?.mediaType === 'video' ? 'video' : 'image');
  const postId = text(input?.postId || input?.videoId, 160);
  const mediaId = text(input?.mediaId, 160);
  const index = Math.max(1, Number(input?.index) || 1);
  const id = text(input?.id, 180) || `${postId}-${mediaId || index}-${type}-${now()}-${Math.random().toString(36).slice(2, 8)}`;
  const primaryUrl = text(input?.url, 4000);
  const backupUrls = [...new Set((Array.isArray(input?.backupUrls) ? input.backupUrls : [])
    .map((value) => text(value, 4000))
    .filter((url) => url !== primaryUrl && allowedMediaUrl(url)))].slice(0, 12);
  const backupMeta = (Array.isArray(input?.backupMeta) ? input.backupMeta : []).slice(0, 12);
  const downloadKey = text(input?.downloadKey, 220) || downloadKeyOf({ ...input, postId, mediaId, index, type });
  return {
    id,
    postId,
    shortcode: text(input?.shortcode, 80),
    mediaId,
    index,
    totalCount: Math.max(1, Number(input?.totalCount) || 1),
    mediaType: type === 'cover' ? 'image' : type,
    outputVariant: text(input?.outputVariant, 20),
    plannedMediaIds: (Array.isArray(input?.plannedMediaIds) ? input.plannedMediaIds : []).map((value) => text(value, 80)).filter(Boolean).slice(0, 100),
    videoId: postId,
    creatorId: text(input?.creatorId, 160),
    author: text(input?.author, 160),
    title: text(input?.title, 300),
    caption: text(input?.caption, 2000),
    publishTime: text(input?.publishTime, 80),
    pageUrl: text(input?.pageUrl, 2000),
    url: primaryUrl,
    primaryUrl,
    backupUrls,
    backupMeta,
    backupIndex: 0,
    type,
    quality: text(input?.quality, 80),
    format: text(input?.format, 30),
    filename: safeFilename(input?.filename, { ...input, type, videoId: postId }),
    saveAs: input?.saveAs === true,
    coverUrl: text(input?.coverUrl, 4000),
    width: Math.max(0, Number(input?.width) || 0),
    height: Math.max(0, Number(input?.height) || 0),
    downloadKey,
    scopeKey: text(input?.scopeKey, 80) || 'legacy',
    batchId: text(input?.batchId, 80),
    clientRequestId: text(input?.clientRequestId, 120),
    queue: input?.queue === 'creator' ? 'creator' : 'current',
    validateMedia: input?.validateMedia === true,
    saveMetadata: input?.saveMetadata === true,
    recordHistory: input?.recordHistory !== false,
    priority: Math.max(0, Number(input?.priority) || 0),
    metadataAttached: false,
    status: allowedMediaUrl(primaryUrl) ? 'waiting' : 'resolving',
    progress: 0,
    bytesReceived: 0,
    totalBytes: 0,
    downloadId: null,
    error: '',
    createdAt: now(),
    updatedAt: now()
  };
}

function briefUrl(value) {
  try {
    const url = new URL(String(value || ''));
    const tail = url.pathname.split('/').filter(Boolean).pop() || '';
    return url.hostname + '/' + tail.slice(0, 48);
  } catch (_) {
    return 'invalid-url';
  }
}

function debugLog(message, extra) {
  const line = {
    time: new Date().toISOString().slice(11, 19),
    message,
    extra: extra || ''
  };
  console.log('[InstagramDL]', line.time, message, extra || '');
  try { Promise.resolve(EXT.runtime.sendMessage({ type: 'INSTAGRAM_DL_DEBUG', line })).catch(() => {}); } catch (_) {}
}

async function discardFailedDownload(downloadId, options = {}) {
  if (!Number.isInteger(downloadId)) return { ok: false, reason: 'invalid-id' };
  const notes = [];
  const found = await DownloaderKit.runtime.invoke(EXT.downloads.search, EXT.downloads, [{ id: downloadId }]).catch(() => []);
  const item = found?.[0];
  if (!item) {
    debugLog('清除失败下载', 'id=' + downloadId + ' 记录不存在');
    return { ok: true, reason: 'missing' };
  }
  if (!ownedDownload(item)) {
    debugLog('清除失败下载', 'id=' + downloadId + ' 非本扩展归属，跳过删文件');
    return { ok: false, reason: 'not-owned' };
  }
  try { await DownloaderKit.runtime.invoke(EXT.downloads.cancel, EXT.downloads, [downloadId]); notes.push('已取消'); }
  catch (error) { notes.push('取消失败:' + (error?.message || error)); }
  // Only delete when ownership is explicit (FIX-013); never remove another extension's files.
  const ownershipCertain = item.byExtensionId === EXT.runtime.id;
  const allowDelete = ownershipCertain && (options.removeFile === true
    || item.state === 'interrupted'
    || looksLikeHtmlDump(item)
    || (item.state === 'complete' && (Number(item.bytesReceived) || 0) < 1024));
  if (allowDelete) {
    try { await DownloaderKit.runtime.invoke(EXT.downloads.removeFile, EXT.downloads, [downloadId]); notes.push('已删文件'); }
    catch (error) { notes.push('删文件失败:' + (error?.message || error)); }
  } else {
    notes.push(ownershipCertain ? '保留本地文件' : '归属不明，仅清记录');
  }
  try { await DownloaderKit.runtime.invoke(EXT.downloads.erase, EXT.downloads, [{ id: downloadId }]); notes.push('已清除记录'); }
  catch (error) { notes.push('清除失败:' + (error?.message || error)); }
  debugLog('清除失败下载', 'id=' + downloadId + ' ' + notes.join(' | '));
  return { ok: true, notes };
}

function syncCandidateMeta(task, candidate) {
  if (!candidate || typeof candidate !== 'object') return;
  if (candidate.format) task.format = text(candidate.format, 12);
  if (Number(candidate.width) > 0) task.width = Number(candidate.width);
  if (Number(candidate.height) > 0) task.height = Number(candidate.height);
  if (candidate.width && candidate.height) task.quality = candidate.width + 'x' + candidate.height;
}

function nextDownloadAddress(task) {
  const index = Number(task.backupIndex) || 0;
  const next = Array.isArray(task.backupUrls) ? task.backupUrls[index] : '';
  if (!allowedMediaUrl(next)) return false;
  task.backupIndex = index + 1;
  task.url = next;
  const meta = Array.isArray(task.backupMeta) ? task.backupMeta[index] : null;
  syncCandidateMeta(task, meta);
  task.status = 'waiting';
  task.downloadId = null;
  task.error = '';
  task.progress = 0;
  task.bytesReceived = 0;
  task.totalBytes = 0;
  task.retryAfter = 0;
  task.updatedAt = now();
  return true;
}

const NETWORK_RETRY_LIMIT = 2;
const NETWORK_RETRY_DELAY_MS = 400;
let retryTimer = 0;

function armRetrySchedule(at) {
  const wait = Math.max(0, Number(at) - Date.now());
  if (retryTimer) clearTimeout(retryTimer);
  retryTimer = setTimeout(() => {
    retryTimer = 0;
    requestSchedule();
  }, wait);
}

function interruptCodeFrom(error, item) {
  const fromItem = String(item?.error || '');
  if (fromItem) return fromItem;
  const match = String(error?.message || error || '').match(/\b(USER_CANCELED|USER_SHUTDOWN|NETWORK_[A-Z]+|SERVER_[A-Z]+|FILE_[A-Z]+|CRASH)\b/);
  return match ? match[1] : '';
}

function classifyFailure(errorCode, invalidMedia) {
  if (invalidMedia) return 'invalid';
  const code = String(errorCode || '');
  if (/^(?:access_denied|denied)$/i.test(code)) return 'denied';
  if (/^(?:login_required|login)$/i.test(code)) return 'login_required';
  if (/^(?:rate_limited|rate)$/i.test(code)) return 'rate_limited';
  if (/^(?:expired)$/i.test(code)) return 'expired';
  if (/^(?:invalid_media|invalid)$/i.test(code)) return 'invalid';
  if (/^USER_CANCELED$/i.test(code)) return 'cancel';
  if (/^NETWORK_DISCONNECTED$/i.test(code)) return 'offline';
  if (/^FILE_(?:BLOCKED|SECURITY_CHECK_FAILED|VIRUS_INFECTED)$/i.test(code)) return 'denied';
  if (/^FILE_(?:FAILED|ACCESS_DENIED|NO_SPACE|NAME_TOO_LONG|TOO_LARGE)$/i.test(code)) return 'storage';
  if (/^SERVER_BAD_CONTENT$/i.test(code)) return 'expired';
  if (/^SERVER_UNAUTHORIZED$/i.test(code)) return 'login_required';
  if (/^SERVER_(?:FORBIDDEN|CERT_PROBLEM|CROSS_ORIGIN_REDIRECT)$/i.test(code)) return 'denied';
  if (/^FILE_(?:TOO_SHORT|HASH_MISMATCH)$/i.test(code)) return 'invalid';
  if (/^(?:network)$|^NETWORK_|^SERVER_(?:FAILED|UNREACHABLE|NO_RANGE|CONTENT_LENGTH_MISMATCH)$|^FILE_TRANSIENT_ERROR$/i.test(code)) return 'network';
  return 'unknown';
}

function parkForRetry(task, delayMs) {
  task.status = 'waiting';
  task.downloadId = null;
  task.error = '';
  task.progress = 0;
  task.bytesReceived = 0;
  task.totalBytes = 0;
  task.retryAfter = Date.now() + Math.max(0, delayMs || 0);
  task.updatedAt = now();
}

async function failTask(task, message) {
  task.status = 'failed';
  task.error = message;
  task.updatedAt = now();
  return { terminal: true, alternate: false, failed: true };
}

async function applyDownloadFailure(task, extra = {}) {
  const kind = extra.kind || classifyFailure(extra.errorCode, extra.invalidMedia === true);
  task.failureKind = kind;
  task.failureCode = text(extra.errorCode || kind, 120);
  if (isTrackedLocal(task) && kind !== 'cancel') {
    return failTask(task, await t('failUnknown'));
  }
  if (kind === 'cancel') {
    task.status = 'cancelled';
    task.error = '';
    task.updatedAt = now();
    return { terminal: true, alternate: false, failed: false };
  }
  if (kind === 'storage') return failTask(task, await t('failStorage'));
  if (kind === 'denied') return failTask(task, await t('failDenied'));
  if (kind === 'login_required') return failTask(task, await t('loginExpired'));
  if (kind === 'rate_limited') return failTask(task, await t('failRateLimited'));
  if (kind === 'offline') return failTask(task, await t('failNetwork'));
  if (kind === 'network') {
    const attempts = Number(task.networkAttempts) || 0;
    if (attempts < NETWORK_RETRY_LIMIT) {
      task.networkAttempts = attempts + 1;
      parkForRetry(task, NETWORK_RETRY_DELAY_MS);
      return { terminal: false, alternate: true, failed: false };
    }
    return failTask(task, await t('failNetwork'));
  }
  if (kind === 'expired' || kind === 'invalid') {
    if (nextDownloadAddress(task)) return { terminal: false, alternate: true, failed: false };
    return failTask(task, await t(kind === 'expired' ? 'needReopen' : 'failInvalid', kind === 'expired' ? { count: 1 } : undefined));
  }
  const message = await t('failUnknown');
  return failTask(task, task.failureCode ? message + ' (' + task.failureCode + ')' : message);
}

async function recoverFromNativeFailure(task, item, extra = {}) {
  const failedId = task.downloadId;
  const result = await applyDownloadFailure(task, {
    errorCode: interruptCodeFrom(extra.error, item),
    invalidMedia: extra.invalidMedia === true
  });
  if (isTrackedLocal(task) && Number.isInteger(failedId)) releaseLocalBlob(failedId);
  if ((result.alternate || result.failed) && Number.isInteger(failedId)) await discardFailedDownload(failedId);
  return result;
}

function makeAttemptId() {
  return 'att-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
}

async function findOwnedDownloadForTask(task) {
  // Never mint a fresh hash here — that can never match the in-flight download.
  // Prefer the unique requestUrl correlation; bare CDN URL matching is ambiguous.
  const requestUrl = text(task.requestUrl, 4500);
  if (!requestUrl) return null;
  let items = await DownloaderKit.runtime.invoke(EXT.downloads.search, EXT.downloads, [{ url: requestUrl }]).catch(() => []) || [];
  if (!items.length) {
    const recent = await DownloaderKit.runtime.invoke(EXT.downloads.search, EXT.downloads, [{
      orderBy: ['-startTime'],
      limit: 40
    }]).catch(() => []) || [];
    items = recent.filter((item) => item.url === requestUrl || item.finalUrl === requestUrl);
  }
  const owned = (items || []).filter((item) => ownedDownload(item));
  const active = owned.filter((item) => item.state === 'in_progress');
  if (active.length === 1) return active[0];
  if (active.length > 1) return null;
  const recentComplete = owned
    .filter((item) => item.state === 'complete' && !invalidCompletedMedia(task, item))
    .sort((a, b) => (b.endTime ? Date.parse(b.endTime) : 0) - (a.endTime ? Date.parse(a.endTime) : 0));
  if (recentComplete.length === 1 && task.attemptStartedAt && Date.now() - task.attemptStartedAt < 120000) {
    const started = recentComplete[0].startTime ? Date.parse(recentComplete[0].startTime) : 0;
    if (!started || started + 5000 >= task.attemptStartedAt) return recentComplete[0];
  }
  return null;
}

async function schedule() {
  if (scheduling) return;
  scheduling = true;
  try {
    while (true) {
      const picked = await withState(async () => {
        const state = await stored();
        if (state.tasks.filter((task) => task.status === 'downloading').length >= cap(state.settings)) return null;
        const nowMs = Date.now();
        const waiting = state.tasks.filter((item) => item.status === 'waiting');
        const ready = waiting.filter((item) => !item.retryAfter || item.retryAfter <= nowMs)
          .sort((a, b) => (Number(b.priority) || 0) - (Number(a.priority) || 0) || (Number(a.createdAt) || 0) - (Number(b.createdAt) || 0));
        const stuckLocal = ready.filter((item) => isTrackedLocal(item));
        for (const local of stuckLocal) {
          await failTask(local, await t('failUnknown'));
          if (local.type === 'meta') releaseMetadataWait(state, local);
          state.history = appendHistory(state.history, local, 'failed', local.error);
        }
        if (stuckLocal.length) {
          await save({ tasks: state.tasks, history: state.history });
          notify('terminal');
        }
        const task = ready.find((item) => !isTrackedLocal(item));
        if (!task) {
          const nextAt = waiting.map((item) => Number(item.retryAfter) || 0).filter((at) => at > nowMs).sort((a, b) => a - b)[0];
          if (nextAt) armRetrySchedule(nextAt);
          return null;
        }
        if (state.settings?.validateMedia === true) task.validateMedia = true;
        task.retryAfter = 0;
        task.status = 'downloading';
        task.downloadId = null;
        task.attemptId = makeAttemptId();
        task.attemptStartedAt = now();
        task.error = '';
        task.updatedAt = now();
        debugLog('开始下载', briefUrl(task.url) + ' 备用' + ((task.backupUrls || []).length - (task.backupIndex || 0)) + '个');
        await save({ tasks: state.tasks });
        notify();
        return { taskId: task.id, attemptId: task.attemptId };
      });
      if (!picked) break;

      // Network probe runs outside the state lock so pause/cancel stay responsive (OPT-13).
      const probeTask = await withState(async () => {
        const state = await stored();
        return state.tasks.find((item) => item.id === picked.taskId && item.attemptId === picked.attemptId) || null;
      });
      if (!probeTask || probeTask.status !== 'downloading') continue;
      const probed = await probeMediaAddress(probeTask);

      const launch = await withState(async () => {
        const state = await stored();
        const task = state.tasks.find((item) => item.id === picked.taskId && item.attemptId === picked.attemptId);
        if (!task || task.status !== 'downloading') return { skipped: true };
        if (!probed.ok) {
          debugLog('跳过预检失败地址', (probed.kind || 'unknown') + ' ' + briefUrl(task.url));
          const result = await applyDownloadFailure(task, {
            kind: classifyFailure(probed.kind, probed.kind === 'invalid_media'),
            errorCode: probed.kind || 'unknown'
          });
          if (result.failed) state.history = appendHistory(state.history, task, 'failed', task.error);
          await save({ tasks: state.tasks, history: state.history });
          notify(task.status === 'waiting' ? 'tasks' : 'terminal');
          return { skipped: true };
        }
        const finalFilename = safeFilename(task.filename, task);
        const requestUrl = downloadRequestUrl(task.url);
        task.requestUrl = requestUrl;
        task.launchState = 'armed';
        task.updatedAt = now();
        rememberRequestedFilename(requestUrl, finalFilename);
        await save({ tasks: state.tasks });
        return { requestUrl, finalFilename, saveAs: task.saveAs === true };
      });
      if (!launch || launch.skipped) continue;

      // Native download stays outside the state lock so cancel/query stay responsive (FIX-015).
      let downloadId = null;
      let downloadError = null;
      try {
        downloadId = await DownloaderKit.runtime.invoke(EXT.downloads.download, EXT.downloads, [{
          url: launch.requestUrl, filename: launch.finalFilename, saveAs: launch.saveAs === true, conflictAction: 'uniquify'
        }]);
      } catch (error) {
        downloadError = error;
        requestedFilenames.delete(launch.requestUrl);
      }

      await withState(async () => {
        const state = await stored();
        const task = state.tasks.find((item) => item.id === picked.taskId && item.attemptId === picked.attemptId);
        if (!task) {
          if (Number.isInteger(downloadId)) await DownloaderKit.runtime.invoke(EXT.downloads.cancel, EXT.downloads, [downloadId]).catch(() => {});
          return;
        }
        if (task.status !== 'downloading') {
          if (Number.isInteger(downloadId)) await DownloaderKit.runtime.invoke(EXT.downloads.cancel, EXT.downloads, [downloadId]).catch(() => {});
          return;
        }
        if (downloadError || !Number.isInteger(downloadId)) {
          task.requestUrl = '';
          const result = await applyDownloadFailure(task, { errorCode: interruptCodeFrom(downloadError) });
          if (result.failed) state.history = appendHistory(state.history, task, 'failed', task.error);
          await save({ tasks: state.tasks, history: state.history });
          notify(task.status === 'waiting' ? 'tasks' : 'terminal');
          return;
        }
        task.downloadId = downloadId;
        task.launchState = 'bound';
        task.updatedAt = now();
        await save({ tasks: state.tasks });
        notify();
        const native = (await DownloaderKit.runtime.invoke(EXT.downloads.search, EXT.downloads, [{ id: downloadId }]).catch(() => []))[0];
        if (ownedDownload(native) && native.state === 'complete' && !invalidCompletedMedia(task, native)) {
          task.status = 'completed';
          task.progress = 100;
          task.bytesReceived = native.bytesReceived || 0;
          task.totalBytes = native.totalBytes || 0;
          task.actualFilename = native.filename || launch.finalFilename;
          task.updatedAt = now();
          state.history = appendHistory(state.history, task, 'completed');
          await rememberCompletedIndex(task);
          await maybeEnqueueMetadata(state, task);
          await save({ tasks: state.tasks, history: state.history });
          notify('terminal');
        } else if (ownedDownload(native) && (native.state === 'interrupted'
          || (native.state === 'complete' && invalidCompletedMedia(task, native)))) {
          debugLog('下载中断', (native.error || '未知') + ' ' + briefUrl(task.url));
          const result = await recoverFromNativeFailure(task, native, {
            invalidMedia: native.state === 'complete' && invalidCompletedMedia(task, native)
          });
          if (result.failed) state.history = appendHistory(state.history, task, 'failed', task.error);
          if (task.type === 'meta' && (task.status === 'failed' || task.status === 'cancelled')) releaseMetadataWait(state, task);
          await save({ tasks: state.tasks, history: state.history });
          notify(task.status === 'waiting' ? 'tasks' : 'terminal');
        }
      });
    }
  } finally {
    scheduling = false;
  }
}

async function reconcile() {
  const state = await stored();
  let changed = false;
  for (const task of state.tasks) {
    if (!ACTIVE.has(task.status)) continue;
    // downloads.download may not have returned before MV3 stops. Prefer binding an
    // owned native download for this attempt instead of creating a duplicate.
    if (!Number.isInteger(task.downloadId)) {
      if (task.status === 'downloading') {
        const bound = await findOwnedDownloadForTask(task);
        if (bound) {
          task.downloadId = bound.id;
          task.updatedAt = now();
          changed = true;
        } else if (isTrackedLocal(task)) {
          await failTask(task, await t('failUnknown'));
          if (task.type === 'meta') releaseMetadataWait(state, task);
          changed = true;
        } else {
          const startedAt = Number(task.attemptStartedAt) || Number(task.updatedAt) || 0;
          if (startedAt && Date.now() - startedAt < 15000) continue;
          task.status = 'waiting';
          task.downloadId = null;
          task.updatedAt = now();
          changed = true;
        }
      }
      if (!Number.isInteger(task.downloadId)) continue;
    }
    const found = await DownloaderKit.runtime.invoke(EXT.downloads.search, EXT.downloads, [{ id: task.downloadId }]).catch(() => []);
    let item = found[0];
    if (!ownedDownload(item)) {
      if (task.status === 'downloading') {
        const bound = await findOwnedDownloadForTask(task);
        if (bound) {
          task.downloadId = bound.id;
          item = bound;
          task.updatedAt = now();
          changed = true;
        } else if (isTrackedLocal(task)) {
          await failTask(task, await t('failUnknown'));
          if (task.type === 'meta') releaseMetadataWait(state, task);
          changed = true;
          continue;
        } else {
          task.status = 'waiting';
          task.downloadId = null;
          task.updatedAt = now();
          changed = true;
          continue;
        }
      } else continue;
    }
    task.bytesReceived = item.bytesReceived || 0;
    task.totalBytes = item.totalBytes || 0;
    if (item.state === 'complete' && !invalidCompletedMedia(task, item)) {
      task.status = 'completed';
      task.progress = 100;
      task.actualFilename = item.filename || task.actualFilename || task.filename || '';
      task.updatedAt = now();
      state.history = appendHistory(state.history, task, 'completed');
      await rememberCompletedIndex(task);
      await maybeEnqueueMetadata(state, task);
      changed = true;
    } else if (item.state === 'complete' && invalidCompletedMedia(task, item)) {
      debugLog('下载到的是网页而不是视频', briefUrl(task.url));
      const result = await recoverFromNativeFailure(task, item, { invalidMedia: true });
      if (result.failed) state.history = appendHistory(state.history, task, 'failed', task.error);
      if (task.type === 'meta' && (task.status === 'failed' || task.status === 'cancelled')) releaseMetadataWait(state, task);
      changed = true;
    } else if (item.paused || task.status === 'paused') {
      task.status = 'paused';
      changed = true;
    } else if (item.state === 'interrupted') {
      const result = await recoverFromNativeFailure(task, item);
      if (result.failed) state.history = appendHistory(state.history, task, 'failed', task.error);
      if (task.type === 'meta' && (task.status === 'failed' || task.status === 'cancelled')) releaseMetadataWait(state, task);
      changed = true;
    } else if (task.status === 'downloading') changed = true;
  }
  if (changed) { await save({ tasks: state.tasks, history: state.history }); notify('terminal'); }
  requestSchedule();
}

async function holdIncompleteForStartup() {
  const state = await stored();
  let changed = false;
  for (const task of state.tasks) {
    if (task.status === 'waiting') {
      task.status = 'paused';
      task.updatedAt = now();
      changed = true;
    } else if (task.status === 'downloading') {
      if (Number.isInteger(task.downloadId)) {
        try {
          await DownloaderKit.runtime.invoke(EXT.downloads.pause, EXT.downloads, [task.downloadId]);
        } catch (_) {
          await DownloaderKit.runtime.invoke(EXT.downloads.cancel, EXT.downloads, [task.downloadId]).catch(() => {});
          task.downloadId = null;
          task.progress = 0;
          task.bytesReceived = 0;
          task.totalBytes = 0;
        }
      }
      task.status = 'paused';
      task.updatedAt = now();
      changed = true;
    }
  }
  if (changed) { await save({ tasks: state.tasks }); notify(); }
  await reconcile();
}

EXT.downloads.onChanged.addListener((delta) => {
  if (!delta?.id) return;
  serial(async () => {
    const state = await stored();
    const task = state.tasks.find((item) => item.downloadId === delta.id);
    if (!task || FINISHED.has(task.status)) return;
    const item = (await DownloaderKit.runtime.invoke(EXT.downloads.search, EXT.downloads, [{ id: delta.id }]).catch(() => []))[0];
    if (item && !ownedDownload(item)) return;
    if (!item && !delta.state) return;
    if (item) {
      task.bytesReceived = item.bytesReceived || task.bytesReceived || 0;
      task.totalBytes = item.totalBytes || task.totalBytes || 0;
      task.progress = task.totalBytes > 0 ? Math.min(100, Math.round(task.bytesReceived * 100 / task.totalBytes)) : task.progress || 0;
      if (task.status === 'downloading') touchSpeed(task, task.bytesReceived);
    }
    const outcome = nativeOutcome(item, delta);
    let terminal = false;
    let alternate = false;
    if (outcome === 'complete' && !invalidCompletedMedia(task, item)) {
      task.status = 'completed'; task.progress = 100;
      task.speedBps = 0;
      clearSpeed(task.id);
      task.actualFilename = item?.filename || task.actualFilename || task.filename || '';
      state.history = appendHistory(state.history, task, 'completed');
      await rememberCompletedIndex(task);
      await maybeEnqueueMetadata(state, task);
      terminal = true;
    } else if (outcome === 'complete' && invalidCompletedMedia(task, item)) {
      debugLog('下载到的是网页而不是视频', briefUrl(task.url));
      clearSpeed(task.id);
      task.speedBps = 0;
      const result = await recoverFromNativeFailure(task, item, { invalidMedia: true });
      alternate = result.alternate;
      terminal = result.terminal;
      if (result.failed) state.history = appendHistory(state.history, task, 'failed', task.error);
    } else if (outcome === 'interrupted' && (item?.error === 'USER_CANCELED' || task.status === 'cancelled')) {
      task.status = 'cancelled';
      task.error = '';
      task.speedBps = 0;
      clearSpeed(task.id);
      terminal = true;
    } else if (item?.paused || task.status === 'paused') {
      task.status = 'paused';
      task.speedBps = 0;
      clearSpeed(task.id);
    } else if (outcome === 'interrupted') {
      debugLog('下载中断', ((item?.error) || '未知') + ' ' + briefUrl(task.url));
      clearSpeed(task.id);
      task.speedBps = 0;
      const result = await recoverFromNativeFailure(task, item);
      alternate = result.alternate;
      terminal = result.terminal;
      if (result.failed) state.history = appendHistory(state.history, task, 'failed', task.error);
    } else if (!outcome && task.status === 'downloading') {
      // Progress-only: keep UI responsive without rewriting storage every byte tick (OPT-15).
      task.updatedAt = now();
      rememberProgressPatch(task);
      notify('progress');
      scheduleProgressPersist();
      return;
    }
    task.updatedAt = now();
    progressPersistQueued = false;
    progressPatches.delete(progressPatchKey(task));
    if (terminal && isTrackedLocal(task)) releaseLocalBlob(delta.id);
    if (task.type === 'meta' && (task.status === 'failed' || task.status === 'cancelled')) releaseMetadataWait(state, task);
    await save({ tasks: state.tasks, history: state.history });
    notify(terminal ? 'terminal' : alternate ? 'tasks' : 'progress');
    requestSchedule();
  });
});

function postGroupKey(task) {
  return [text(task?.scopeKey, 80) || 'legacy', text(task?.shortcode || task?.postId, 160), text(task?.batchId, 80)].join('\0');
}

function collectPostGroup(state, task) {
  const key = postGroupKey(task);
  const related = [...state.tasks, ...state.history].filter((item) => postGroupKey(item) === key && item.type !== 'meta');
  const byMedia = new Map();
  related.forEach((item) => {
    const mediaKey = item.downloadKey || downloadKeyOf(item);
    const prev = byMedia.get(mediaKey);
    if (!prev || (Number(item.updatedAt || item.time) || 0) >= (Number(prev.updatedAt || prev.time) || 0)) {
      byMedia.set(mediaKey, item);
    }
  });
  return [...byMedia.values()].sort((a, b) => (Number(a.index) || 0) - (Number(b.index) || 0));
}

function metadataPayload(task, group = [task]) {
  const media = group.map((item) => ({
    mediaId: item.mediaId || '',
    index: Number(item.index) || 1,
    type: item.mediaType || item.type || '',
    width: Number(item.width) || 0,
    height: Number(item.height) || 0,
    filename: item.actualFilename || item.filename || '',
    status: item.status || 'unknown',
    error: item.error || '',
    bytesReceived: Number(item.bytesReceived) || 0
  }));
  const planned = Array.isArray(task.plannedMediaIds) ? task.plannedMediaIds.map((value) => String(value || '')).filter(Boolean) : [];
  const present = new Set(media.map((item) => String(item.mediaId || '')));
  const missingIds = planned.filter((id) => !present.has(id));
  const expected = planned.length ? planned.length : media.length;
  const missing = planned.length ? missingIds.length : 0;
  const allDone = media.length > 0 && media.every((item) => FINISHED.has(item.status)) && missing === 0;
  return {
    schemaVersion: 2,
    shortcode: task.shortcode || '',
    postId: task.postId || '',
    author: task.author || '',
    caption: task.caption || task.title || '',
    captionTruncated: String(task.caption || '').length >= 2000,
    pageUrl: String(task.pageUrl || '').replace(/[?#].*$/, ''),
    publishTime: task.publishTime || null,
    media,
    expectedMediaCount: expected || null,
    plannedMediaIds: planned,
    missingMediaIds: missingIds,
    missingCount: missing || 0,
    downloadedAt: now(),
    status: allDone
      ? (media.every((item) => item.status === 'completed') ? 'completed' : 'partial')
      : 'in_progress'
  };
}

function sidecarBasePath(task) {
  const name = safeFilename(task.filename, task);
  const slash = name.lastIndexOf('/');
  const dir = slash >= 0 ? name.slice(0, slash + 1) : '';
  const postStem = sanitizePathSegment(text(task.shortcode || task.postId, 80)) || 'instagram';
  return dir + postStem;
}

const localBlobUrls = new Map();

function releaseLocalBlob(downloadId) {
  const id = Number(downloadId);
  const url = localBlobUrls.get(id);
  if (!url) return;
  localBlobUrls.delete(id);
  try { URL.revokeObjectURL(url); } catch (_) {}
}

function releaseMetadataWait(state, task) {
  if (task?.type !== 'meta' || !Number.isInteger(task.downloadId)) return;
  state.tasks.forEach((parent) => {
    const ids = parent.metadataDownloads;
    if (!Array.isArray(ids) || !ids.includes(task.downloadId)) return;
    parent.metadataPending = false;
    parent.metadataDownloads = ids.filter((id) => id !== task.downloadId);
  });
}

function linkMetadataParents(state, task) {
  if (task?.type !== 'meta' || task.status !== 'completed' || !Number.isInteger(task.downloadId)) return;
  state.tasks.forEach((parent) => {
    const ids = Array.isArray(parent.metadataDownloads) ? parent.metadataDownloads : [];
    if (!ids.includes(task.downloadId)) return;
    const metas = ids.map((id) => state.tasks.find((row) => row.type === 'meta' && row.downloadId === id)).filter(Boolean);
    if (metas.length === ids.length && metas.every((row) => row.status === 'completed')) parent.metadataAttached = true;
  });
}

function recordKey(item) {
  return String(item?.attemptId || '') || (String(item?.id || '') + ':' + String(item?.downloadKey || item?.mediaId || ''));
}

function libraryStats(state) {
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  const countUnique = (items, status, since) => {
    const seen = new Set();
    let count = 0;
    items.forEach((item) => {
      if (status && item.status !== status) return;
      const at = Number(item.downloadedAt || item.time || item.updatedAt) || 0;
      if (since && at < since) return;
      const key = recordKey(item);
      if (!key || seen.has(key)) return;
      seen.add(key);
      count += 1;
    });
    return { count, seen };
  };
  const historyDone = countUnique(state.history || [], 'completed');
  const historyFail = countUnique(state.history || [], 'failed');
  const recordKeyOf = recordKey;
  const taskDone = countUnique((state.tasks || []).filter((task) => !historyDone.seen.has(recordKeyOf(task))), 'completed');
  const taskFail = countUnique((state.tasks || []).filter((task) => !historyFail.seen.has(recordKeyOf(task))), 'failed');
  return {
    downloading: (state.tasks || []).filter((task) => task.status === 'downloading').length,
    resolving: (state.tasks || []).filter((task) => task.status === 'resolving').length,
    waiting: (state.tasks || []).filter((task) => task.status === 'waiting').length,
    paused: (state.tasks || []).filter((task) => task.status === 'paused').length,
    completed: historyDone.count + taskDone.count,
    failed: historyFail.count + taskFail.count,
    today: countUnique(state.history || [], 'completed', start.getTime()).count
  };
}

async function maybeEnqueueMetadata(state, task) {
  if (task?.type === 'meta') {
    linkMetadataParents(state, task);
    return;
  }
  const wantMetadata = task.saveMetadata === true || (task.saveMetadata !== false && state.settings?.saveMetadata);
  if (!wantMetadata) return;
  const group = collectPostGroup(state, task);
  const unfinished = group.some((item) => ACTIVE.has(item.status));
  if (unfinished) return;
  if (group.some((item) => item.metadataAttached || item.metadataPending)) return;
  group.forEach((item) => { item.metadataPending = true; });
  const payload = metadataPayload(task, group);
  const base = sidecarBasePath(task);
  const json = JSON.stringify(payload, null, 2);
  const caption = String(task.caption || task.title || '');
  const sidecars = [
    { suffix: '.metadata.json', body: json, mime: 'application/json', format: 'json', variant: 'metadata' },
    { suffix: '.caption.txt', body: caption, mime: 'text/plain', format: 'txt', variant: 'caption' }
  ];
  const downloadIds = [];
  for (const item of sidecars) {
    const dataUrl = 'data:' + item.mime + ';charset=utf-8,' + encodeURIComponent(item.body);
    const filename = safeFilename(base + item.suffix, { ...task, format: item.format, type: 'meta' });
    try {
      const downloadId = await DownloaderKit.runtime.invoke(EXT.downloads.download, EXT.downloads, [{
        url: dataUrl,
        filename,
        conflictAction: 'uniquify',
        saveAs: false
      }]);
      if (!Number.isInteger(downloadId)) continue;
      const sidecar = normalizeTask({
        id: 'meta-' + downloadId,
        postId: task.postId || task.shortcode || 'meta',
        shortcode: task.shortcode || '',
        mediaId: item.variant,
        type: 'meta',
        outputVariant: item.variant,
        author: task.author || '',
        title: task.title || task.shortcode || 'metadata',
        pageUrl: task.pageUrl || '',
        url: 'https://scontent.cdninstagram.com/tracked-file',
        format: item.format,
        filename,
        downloadKey: (task.shortcode || task.postId || 'meta') + ':' + item.variant,
        scopeKey: task.scopeKey || '',
        queue: task.queue || 'current',
        recordHistory: true,
        saveMetadata: false
      });
      sidecar.status = 'downloading';
      sidecar.downloadId = downloadId;
      sidecar.launchState = 'bound';
      sidecar.attemptId = 'meta-' + downloadId;
      sidecar.attemptStartedAt = now();
      sidecar.localFile = true;
      if (!state.tasks.some((row) => row.id === sidecar.id)) state.tasks.push(sidecar);
      downloadIds.push(downloadId);
    } catch (error) {
      debugLog('元数据旁路文件失败', String(error?.message || error));
    }
  }
  group.forEach((item) => {
    const live = state.tasks.find((row) => row.id === item.id) || item;
    if (!downloadIds.length) live.metadataPending = false;
    else live.metadataDownloads = downloadIds.slice();
  });
}

async function refreshTaskResource(task) {
  let path;
  try { path = new URL(task.pageUrl).pathname; } catch (_) { return false; }
  const postMatch = /^\/(?:[\w._]+\/)?(p|reels?)\/([\w-]+)\/?$/.exec(path);
  const storyMatch = /^\/stories\/(?!highlights)([\w._]+)\/([\w-]+)?\/?$/.exec(path);
  const highlightMatch = /^\/stories\/highlights\/([\w-]+)\/?$/.exec(path);
  let result = null;
  if (postMatch && (!task.shortcode || postMatch[2] === task.shortcode)) {
    result = await resolvePostInTab({ shortcode: postMatch[2], kind: postMatch[1] === 'p' ? 'p' : 'reel' }).catch(() => null);
  } else if (storyMatch) {
    result = await resolvePostInTab({
      kind: 'story',
      username: storyMatch[1],
      storyId: storyMatch[2] || task.mediaId || task.postId || ''
    }).catch(() => null);
  } else if (highlightMatch) {
    result = await resolvePostInTab({
      kind: 'highlight',
      highlightId: highlightMatch[1],
      storyId: task.mediaId || task.postId || ''
    }).catch(() => null);
  } else {
    return false;
  }
  const post = result?.post;
  if (!post) return false;
  if (task.shortcode && post.shortcode && post.shortcode !== task.shortcode) return false;
  const index = Number(task.index) || 1;
  const mediaType = task.type === 'cover' ? 'image' : task.type;
  const matches = (post.media || []).filter((media) => {
    const typeOk = (media.type === 'video' ? 'video' : 'image') === (mediaType === 'video' ? 'video' : 'image');
    const indexOk = Number(media.index) === index;
    const idOk = !task.mediaId || String(media.id) === String(task.mediaId)
      || (task.type === 'cover' && String(media.id) + '-cover' === String(task.mediaId));
    return typeOk && indexOk && idOk;
  });
  if (matches.length !== 1) return false;
  const media = matches[0];
  const candidates = mediaType === 'video' ? (media.videoCandidates || []) : (media.imageCandidates || []);
  const stale = new Set([task.url, task.primaryUrl, ...(task.backupUrls || [])]);
  const fresh = (candidates || [])
    .map((candidate) => ({
      url: candidate.url,
      width: candidate.width || 0,
      height: candidate.height || 0,
      format: candidate.format || ''
    }))
    .filter((candidate) => allowedMediaUrl(candidate.url) && !stale.has(candidate.url))
    .slice(0, 13);
  if (!fresh.length) return false;
  task.primaryUrl = fresh[0].url;
  task.url = fresh[0].url;
  task.backupUrls = fresh.slice(1).map((item) => item.url);
  task.backupMeta = fresh.slice(1);
  task.backupIndex = 0;
  syncCandidateMeta(task, fresh[0]);
  if (post.caption) task.caption = text(post.caption, 2000);
  return true;
}

async function control(state, id, action) {
  const task = state.tasks.find((item) => item.id === id);
  if (!task) throw new Error(await t('taskNotFound'));
  if (!['pause', 'resume', 'cancel', 'retry', 'prioritize'].includes(action)) throw new Error(await t('invalidAction'));
  if (!canTransition(task, action)) return task;
  if (action === 'pause') {
    if (task.status === 'downloading' && Number.isInteger(task.downloadId)) {
      try {
        await DownloaderKit.runtime.invoke(EXT.downloads.pause, EXT.downloads, [task.downloadId]);
      } catch (_) {
        await DownloaderKit.runtime.invoke(EXT.downloads.cancel, EXT.downloads, [task.downloadId]).catch(() => {});
        task.downloadId = null;
      }
    }
    task.status = 'paused';
  } else if (action === 'resume') {
    if (Number.isInteger(task.downloadId)) {
      try {
        await DownloaderKit.runtime.invoke(EXT.downloads.resume, EXT.downloads, [task.downloadId]);
        task.status = 'downloading';
      } catch (_) {
        await DownloaderKit.runtime.invoke(EXT.downloads.cancel, EXT.downloads, [task.downloadId]).catch(() => {});
        task.status = 'waiting';
        task.downloadId = null;
        task.progress = 0;
        task.bytesReceived = 0;
        task.totalBytes = 0;
      }
    } else {
      task.status = allowedMediaUrl(task.url) ? 'waiting' : 'failed';
      if (task.status === 'failed') task.error = await t('needReopen', { count: 1 });
    }
  } else if (action === 'cancel') {
    task.status = 'cancelled';
    task.error = '';
    if (Number.isInteger(task.downloadId)) await DownloaderKit.runtime.invoke(EXT.downloads.cancel, EXT.downloads, [task.downloadId]).catch(() => {});
  } else if (action === 'retry') {
    const reopen = await t('needReopen', { count: 1 });
    if (task.failureKind === 'denied' || task.failureKind === 'login_required' || task.failureKind === 'rate_limited') {
      return task;
    }
    if (task.failureKind === 'expired' || (!task.failureKind && task.error === reopen)) {
      if (!await refreshTaskResource(task)) {
        await failTask(task, reopen);
        return task;
      }
    }
    if (!allowedMediaUrl(task.primaryUrl || task.url)) throw new Error(await t('needReopen', { count: 1 }));
    task.status = 'waiting';
    task.downloadId = null;
    task.error = '';
    task.progress = 0;
    task.bytesReceived = 0;
    task.totalBytes = 0;
    task.url = task.primaryUrl || task.url;
    task.backupIndex = 0;
    task.networkAttempts = 0;
    task.retryAfter = 0;
    task.failureKind = '';
    task.failureCode = '';
    task.attemptId = makeAttemptId();
    task.attemptStartedAt = 0;
  } else if (action === 'prioritize') {
    const top = state.tasks.reduce((max, item) => Math.max(max, Number(item.priority) || 0), 0);
    task.priority = top + 1;
  }
  task.updatedAt = now();
  return task;
}

EXT.runtime.onMessage.addListener((message, sender, respond) => {
  const type = message?.type;
  if (!String(type || '').startsWith('INSTAGRAM_DL_') || type === 'INSTAGRAM_DL_TASKS_CHANGED' || type === 'INSTAGRAM_DL_DEBUG' || type === 'INSTAGRAM_DL_PAGE_INFO' || type === 'INSTAGRAM_DL_READ_PAGE_INFO' || type === 'INSTAGRAM_DL_GET_INFO' || type === 'INSTAGRAM_DL_RESOLVE_POST_TAB' || type === 'INSTAGRAM_DL_GET_POST' || type === 'INSTAGRAM_DL_CACHE_READ' || type === 'INSTAGRAM_DL_CACHE_WRITE' || type === 'INSTAGRAM_DL_CACHE_CLEAR_SCOPE') return undefined;
  if (!isTrustedSender(sender)) {
    respond({ ok: false, error: 'untrusted-sender' });
    return true;
  }
  serial(async () => {
    const state = await stored();
    if (type === 'INSTAGRAM_DL_SETTINGS_GET') {
      return { ok: true, settings: state.settings || {}, revision: Number(state.settings?.revision) || 0 };
    }
    if (type === 'INSTAGRAM_DL_SETTINGS_UPDATE') {
      const patch = message.patch && typeof message.patch === 'object' ? message.patch : {};
      const allowed = [
        'filenameTemplate', 'directoryTemplate', 'folderLayout', 'creatorFolders', 'carouselFolders',
        'saveMetadata', 'zipPackaging', 'validateMedia', 'panelLayout', 'imageQuality', 'imageConvert', 'keepOriginalImages', 'extractAudio',
        'maxConcurrentDownloads', 'skipDownloaded', 'recordHistory', 'showFloatingButton',
        'downloadLocation', 'hideAds'
      ];
      if (message.expectedRevision != null && Number(message.expectedRevision) !== Number(state.settings?.revision || 0)) {
        return { ok: false, errorCode: 'revision_conflict', revision: Number(state.settings?.revision) || 0, settings: state.settings || {} };
      }
      const merged = { ...(state.settings || {}) };
      for (const key of allowed) {
        if (!Object.prototype.hasOwnProperty.call(patch, key)) continue;
        if (key === 'filenameTemplate') {
          merged.filenameTemplate = DownloaderKit.settings?.validate
            ? DownloaderKit.settings.validate(patch.filenameTemplate)
            : text(patch.filenameTemplate, 180);
          continue;
        }
        if (key === 'directoryTemplate') {
          merged.directoryTemplate = DownloaderKit.settings?.validateDirectoryTemplate
            ? DownloaderKit.settings.validateDirectoryTemplate(patch.directoryTemplate)
            : text(patch.directoryTemplate, 180);
          continue;
        }
        if (key === 'folderLayout') {
          merged.folderLayout = ['flat', 'author', 'author-type', 'author-month', 'author-shortcode', 'archive'].includes(patch.folderLayout)
            ? patch.folderLayout : (merged.folderLayout || 'flat');
          continue;
        }
        if (key === 'imageConvert') {
          merged.imageConvert = ['original', 'jpeg', 'png', 'webp'].includes(patch.imageConvert) ? patch.imageConvert : 'original';
          continue;
        }
        if (key === 'maxConcurrentDownloads') {
          const n = Number(patch.maxConcurrentDownloads);
          merged.maxConcurrentDownloads = n === 2 || n === 3 ? n : 1;
          continue;
        }
        const booleanKeys = new Set(['creatorFolders', 'carouselFolders', 'saveMetadata', 'zipPackaging', 'validateMedia', 'keepOriginalImages', 'extractAudio', 'skipDownloaded', 'recordHistory', 'showFloatingButton', 'hideAds']);
        if (booleanKeys.has(key)) {
          if (typeof patch[key] === 'boolean') merged[key] = patch[key];
          continue;
        }
        if (key === 'panelLayout' && ['auto', 'standard', 'compact'].includes(patch[key])) {
          merged.panelLayout = patch[key];
          continue;
        }
        if (key === 'imageQuality' && ['highest', 'display'].includes(patch[key])) {
          merged.imageQuality = patch[key];
          continue;
        }
        if (key === 'downloadLocation' && ['default', 'ask'].includes(patch[key])) {
          merged.downloadLocation = patch[key];
          continue;
        }
      }
      merged.revision = (Number(state.settings?.revision) || 0) + 1;
      merged.version = Math.max(1, Number(merged.version) || 1);
      await DownloaderKit.runtime.storageSet({ [SETTINGS_KEY]: merged }, EXT);
      return { ok: true, settings: merged, revision: merged.revision };
    }
    if (type === 'INSTAGRAM_DL_EXTRACT_AUDIO') {
      const source = text(message.url, 4000);
      if (!allowedMediaUrl(source)) return { ok: false, errorCode: 'invalid_url', error: await t('invalidAction') };
      if (!DownloaderKit.mp4Audio?.extractAudioM4a) return { ok: false, errorCode: 'unavailable', error: 'audio extract unavailable' };
      let buffer;
      try {
        const response = await fetch(source, { credentials: 'include', cache: 'no-store' });
        if (!response.ok) return { ok: false, errorCode: response.status === 401 ? 'login_required' : (response.status === 403 ? 'access_denied' : 'network'), error: 'fetch ' + response.status };
        if (Number(response.headers.get('content-length')) > 80 * 1024 * 1024) return { ok: false, errorCode: 'too_large', error: 'too large' };
        buffer = await response.arrayBuffer();
      } catch (error) {
        return { ok: false, errorCode: 'network', error: String(error?.message || error) };
      }
      if (buffer.byteLength > 80 * 1024 * 1024) return { ok: false, errorCode: 'too_large', error: 'too large' };
      const extracted = DownloaderKit.mp4Audio.extractAudioM4a(buffer);
      if (!extracted?.ok) return { ok: false, errorCode: extracted?.errorCode || 'unsupported', error: extracted?.errorCode || 'unsupported' };
      const blobUrl = URL.createObjectURL(new Blob([extracted.bytes], { type: 'audio/mp4' }));
      let downloadId = null;
      try {
        const filename = safeFilename(message.filename || 'audio.m4a', { type: 'audio', format: 'm4a', author: message.author || 'instagram', postId: message.postId || 'audio' });
        downloadId = await DownloaderKit.runtime.invoke(EXT.downloads.download, EXT.downloads, [{
          url: blobUrl,
          filename,
          conflictAction: 'uniquify',
          saveAs: message.saveAs === true
        }]);
        if (!Number.isInteger(downloadId)) {
          URL.revokeObjectURL(blobUrl);
          return { ok: false, errorCode: 'download_failed', error: await t('failUnknown') };
        }
        localBlobUrls.set(downloadId, blobUrl);
        const task = normalizeTask({
          id: text(message.taskId, 180) || ('audio-' + downloadId),
          postId: message.postId || message.shortcode || 'audio',
          shortcode: message.shortcode || '',
          mediaId: message.mediaId || '',
          type: 'audio',
          outputVariant: 'm4a',
          author: message.author || '',
          title: message.title || filename,
          pageUrl: message.pageUrl || '',
          url: 'https://scontent.cdninstagram.com/tracked-file',
          format: 'm4a',
          filename,
          downloadKey: message.downloadKey || '',
          scopeKey: message.scopeKey || '',
          queue: 'current',
          recordHistory: message.recordHistory !== false,
          saveMetadata: false
        });
        task.status = 'downloading';
        task.downloadId = downloadId;
        task.launchState = 'bound';
        task.attemptId = 'audio-' + downloadId;
        task.attemptStartedAt = now();
        task.localFile = true;
        if (!state.tasks.some((item) => item.id === task.id)) state.tasks.push(task);
        await save({ tasks: state.tasks });
        notify('tasks');
        return { ok: true, downloadId, filename, taskId: task.id };
      } catch (error) {
        if (!Number.isInteger(downloadId)) {
          try { URL.revokeObjectURL(blobUrl); } catch (_) {}
        }
        throw error;
      }
    }
    if (type === 'INSTAGRAM_DL_SAVE_FILE') {
      const SAVE_FILE_MAX = 12 * 1024 * 1024;
      const rawDataUrl = String(message.dataUrl || '');
      if (rawDataUrl.length > SAVE_FILE_MAX) {
        return { ok: false, errorCode: 'payload_too_large', error: await t('zipTooLarge') };
      }
      const dataUrl = text(rawDataUrl, SAVE_FILE_MAX);
      if (dataUrl.length !== rawDataUrl.trim().length) {
        return { ok: false, errorCode: 'payload_truncated', error: await t('zipTooLarge') };
      }
      const filenameFormat = /image\/png/i.test(dataUrl) ? 'png'
        : /image\/webp/i.test(dataUrl) ? 'webp'
          : /image\/jpe?g/i.test(dataUrl) ? 'jpg'
            : /audio\/mp4/i.test(dataUrl) ? 'm4a'
              : 'zip';
      const trackedType = filenameFormat === 'm4a' ? 'audio' : (filenameFormat === 'zip' ? 'zip' : 'image');
      const filename = safeFilename(message.filename || ('instagram.' + filenameFormat), { type: trackedType, format: filenameFormat, author: 'instagram', postId: 'file' });
      if (!/^data:(?:application\/(?:zip|octet-stream|x-zip-compressed)|image\/(?:jpeg|jpg|png|webp)|audio\/mp4);base64,/i.test(dataUrl)) {
        return { ok: false, errorCode: 'invalid_payload', error: await t('invalidAction') };
      }
      const downloadId = await DownloaderKit.runtime.invoke(EXT.downloads.download, EXT.downloads, [{
        url: dataUrl,
        filename,
        conflictAction: 'uniquify',
        saveAs: message.saveAs === true
      }]);
      let taskId = '';
      if (message.track === true && Number.isInteger(downloadId)) {
        const task = normalizeTask({
          id: text(message.taskId, 180) || ('file-' + downloadId),
          postId: message.postId || message.shortcode || 'file',
          shortcode: message.shortcode || '',
          mediaId: message.mediaId || '',
          index: message.index || 1,
          type: trackedType,
          outputVariant: message.outputVariant || filenameFormat,
          author: message.author || '',
          title: message.title || filename,
          pageUrl: message.pageUrl || '',
          url: 'https://scontent.cdninstagram.com/tracked-file',
          format: filenameFormat,
          filename,
          downloadKey: message.downloadKey || '',
          scopeKey: message.scopeKey || '',
          queue: 'current',
          recordHistory: message.recordHistory !== false,
          saveMetadata: false,
          plannedMediaIds: message.plannedMediaIds
        });
        task.status = 'downloading';
        task.downloadId = downloadId;
        task.launchState = 'bound';
        task.attemptId = 'save-' + downloadId;
        task.attemptStartedAt = now();
        task.localFile = true;
        task.progress = 0;
        if (!state.tasks.some((item) => item.id === task.id)) state.tasks.push(task);
        taskId = task.id;
        await save({ tasks: state.tasks });
        notify('tasks');
      }
      return { ok: true, downloadId, filename, taskId };
    }
    if (type === 'INSTAGRAM_DL_OPEN_WORKBENCH') {
      const url = EXT.runtime.getURL('workbench/index.html');
      if (!EXT.tabs?.create) throw new Error(await t('cannotOpenDownloads'));
      const existing = await DownloaderKit.runtime.invoke(EXT.tabs.query, EXT.tabs, [{ url }]).catch(() => []) || [];
      if (existing[0]?.id != null) {
        await DownloaderKit.runtime.invoke(EXT.tabs.update, EXT.tabs, [existing[0].id, { active: true }]);
        if (existing[0].windowId != null && EXT.windows?.update) {
          await DownloaderKit.runtime.invoke(EXT.windows.update, EXT.windows, [existing[0].windowId, { focused: true }]).catch(() => {});
        }
        return { ok: true, reused: true, tabId: existing[0].id };
      }
      const tab = await DownloaderKit.runtime.invoke(EXT.tabs.create, EXT.tabs, [{ url }]);
      return { ok: true, reused: false, tabId: tab?.id };
    }
    if (type === 'INSTAGRAM_DL_HISTORY_EXPORT') {
      const format = message.format === 'csv' ? 'csv' : 'json';
      const query = text(message.query, 120).toLowerCase();
      const status = text(message.status, 40);
      const author = text(message.author, 80).toLowerCase();
      const mediaType = text(message.mediaType, 20);
      const from = Number(message.from) || 0;
      const to = Number(message.to) || 0;
      const source = (Array.isArray(state.history) ? state.history : []).filter((item) => {
        if (status && status !== 'all' && item.status !== status) return false;
        if (author && !String(item.author || '').toLowerCase().includes(author)) return false;
        if (mediaType && mediaType !== 'all' && String(item.mediaType || item.type || '') !== mediaType) return false;
        const at = Number(item.time || item.downloadedAt) || 0;
        if (from && at < from) return false;
        if (to && at > to) return false;
        if (!query) return true;
        return [item.title, item.author, item.filename, item.shortcode, item.postId].join(' ').toLowerCase().includes(query);
      });
      const items = source.map((item) => ({
        id: item.id,
        attemptId: item.attemptId || '',
        scopeKey: item.scopeKey || '',
        author: item.author || '',
        postId: item.postId || item.shortcode || '',
        shortcode: item.shortcode || '',
        index: item.index || 1,
        mediaType: item.mediaType || item.type || '',
        filename: item.actualFilename || item.filename || '',
        status: item.status || '',
        error: item.error || '',
        failureCode: item.failureCode || '',
        time: item.time || item.downloadedAt || 0,
        pageUrl: String(item.pageUrl || '').replace(/[?#].*$/, ''),
        width: item.width || 0,
        height: item.height || 0,
        bytesReceived: item.bytesReceived || 0
      }));
      if (format === 'csv') {
        const headers = ['id', 'attemptId', 'scopeKey', 'author', 'postId', 'shortcode', 'index', 'mediaType', 'filename', 'status', 'error', 'failureCode', 'time', 'pageUrl', 'width', 'height', 'bytesReceived'];
        const escape = (value) => {
          let textValue = String(value ?? '').replace(/[\u0000-\u001f]/g, ' ');
          if (/^[\s]*[=+\-@|]/.test(textValue)) textValue = "'" + textValue;
          if (/[",\n\r]/.test(textValue)) return '"' + textValue.replace(/"/g, '""') + '"';
          return textValue;
        };
        const lines = [headers.join(',')].concat(items.map((row) => headers.map((key) => escape(row[key])).join(',')));
        return { ok: true, format, count: items.length, csv: '\uFEFF' + lines.join('\r\n'), items };
      }
      return { ok: true, format, count: items.length, items };
    }
    if (type === 'INSTAGRAM_DL_INDEX_HAS') {
      return downloadIndexHas(message.keys, message.scopeKey);
    }
    if (type === 'INSTAGRAM_DL_INDEX_RESET') {
      if (message.confirm !== true) throw new Error(await t('invalidAction'));
      return downloadIndexReset(message.scopeKey);
    }
    if (type === 'INSTAGRAM_DL_QUEUE_LIST' || type === 'INSTAGRAM_DL_TASK_QUERY') {
      const migrated = migrateTaskQueues(state.tasks);
      const finished = await syncActiveDownloads(state);
      if (finished || migrated) {
        await save({ tasks: state.tasks, history: state.history });
        if (finished) notify('terminal');
      }
      requestSchedule();
      if (type === 'INSTAGRAM_DL_QUEUE_LIST' && message.light !== true) {
        return { ok: true, tasks: state.tasks, stats: libraryStats(state) };
      }
      const status = text(message.status || message.filter, 40);
      const query = text(message.query, 120).toLowerCase();
      const limit = Math.min(200, Math.max(1, Number(message.limit) || 100));
      const offset = Math.max(0, Number(message.offset) || 0);
      let items = state.tasks.slice();
      if (status && status !== 'all') {
        items = items.filter((task) => task.status === status
          || (status === 'downloading' && task.status === 'resolving')
          || (status === 'active' && ACTIVE.has(task.status)));
      }
      if (query) {
        items = items.filter((task) => [task.title, task.author, task.filename, task.shortcode, task.id]
          .join(' ').toLowerCase().includes(query));
      }
      items.sort((a, b) => (Number(b.updatedAt) || 0) - (Number(a.updatedAt) || 0));
      const total = items.length;
      items = items.slice(offset, offset + limit).map((task) => ({
        id: task.id,
        status: task.status,
        title: task.title,
        author: task.author,
        filename: task.actualFilename || task.filename,
        shortcode: task.shortcode,
        progress: task.progress,
        bytesReceived: task.bytesReceived,
        totalBytes: task.totalBytes,
        speedBps: task.speedBps || 0,
        error: task.error,
        failureKind: task.failureKind,
        queue: task.queue,
        updatedAt: task.updatedAt,
        createdAt: task.createdAt,
        pageUrl: String(task.pageUrl || '').replace(/[?#].*$/, ''),
        downloadId: task.downloadId || null,
        mediaType: task.mediaType || task.type || '',
        type: task.type || '',
        scopeKey: task.scopeKey || '',
        mediaId: task.mediaId || '',
        index: task.index || 1,
        outputVariant: task.outputVariant || '',
        attemptId: task.attemptId || '',
        downloadKey: task.downloadKey || '',
        priority: task.priority || 0,
        actualFilename: task.actualFilename || ''
      }));
      return {
        ok: true,
        tasks: type === 'INSTAGRAM_DL_QUEUE_LIST' ? items : undefined,
        items,
        total,
        offset,
        limit,
        stats: libraryStats(state)
      };
    }
    if (type === 'INSTAGRAM_DL_HISTORY_LIST') {
      const stats = libraryStats(state);
      if (message.limit == null) return { ok: true, history: state.history, total: state.history.length, stats };
      const limit = Math.min(400, Math.max(1, Number(message.limit) || 50));
      const offset = Math.max(0, Number(message.offset) || 0);
      const history = state.history.slice(offset, offset + limit).map((item) => ({
        id: item.id,
        attemptId: item.attemptId || '',
        status: item.status || '',
        title: item.title || '',
        author: item.author || '',
        shortcode: item.shortcode || item.postId || '',
        postId: item.postId || '',
        mediaId: item.mediaId || '',
        index: item.index || 1,
        mediaType: item.mediaType || item.type || '',
        type: item.type || '',
        filename: item.actualFilename || item.filename || '',
        pageUrl: String(item.pageUrl || '').replace(/[?#].*$/, ''),
        scopeKey: item.scopeKey || '',
        downloadKey: item.downloadKey || '',
        outputVariant: item.outputVariant || '',
        time: item.time || item.downloadedAt || 0,
        error: item.error || '',
        failureCode: item.failureCode || '',
        downloadId: item.downloadId || null,
        width: item.width || 0,
        height: item.height || 0
      }));
      return { ok: true, history, total: state.history.length, offset, limit, stats };
    }
    if (type === 'INSTAGRAM_DL_HISTORY_CLEAR') { state.history = []; await save({ history: state.history }); notify('history'); return { ok: true }; }
    if (type === 'INSTAGRAM_DL_HISTORY_DELETE') {
      const id = text(message.id, 180);
      const attemptId = text(message.attemptId, 120);
      if (!id && !attemptId) throw new Error(await t('invalidAction'));
      const before = state.history.length;
      state.history = state.history.filter((item) => {
        if (attemptId) return item.attemptId !== attemptId;
        return item.id !== id;
      });
      if (state.history.length === before) return { ok: false, errorCode: 'not_found' };
      await save({ history: state.history });
      notify('history');
      return { ok: true, removed: attemptId || id };
    }
    if (type === 'INSTAGRAM_DL_OPEN_DOWNLOAD_SETTINGS') {
      const store = DownloaderKit.runtime.detectStore();
      const url = store === 'firefox' ? 'about:preferences#general' : store === 'edge' ? 'edge://settings/downloads' : 'chrome://settings/downloads';
      await DownloaderKit.runtime.invoke(EXT.tabs.create, EXT.tabs, [{ url }]);
      return { ok: true };
    }
    if (type === 'INSTAGRAM_DL_OPEN_DOWNLOADS') {
      const url = typeof browser !== 'undefined' && browser.runtime?.getBrowserInfo ? 'about:downloads' : 'chrome://downloads/';
      if (!EXT.tabs?.create) throw new Error(await t('cannotOpenDownloads'));
      await DownloaderKit.runtime.invoke(EXT.tabs.create, EXT.tabs, [{ url }]);
      return { ok: true };
    }
    if (type === 'INSTAGRAM_DL_DATA_CLEAR') {
      const scope = message.scope;
      if (!['history', 'tasks', 'finished', 'cache', 'index', 'all'].includes(scope)) throw new Error(await t('invalidClearScope'));
      if (scope === 'cache' || scope === 'all') await clearResourceCache();
      if (scope === 'index' || scope === 'all') await downloadIndexReset(text(message.scopeKey, 80)).catch(() => {});
      if (scope === 'history' || scope === 'all') state.history = [];
      if (scope === 'finished') {
        state.tasks = state.tasks.filter((task) => !FINISHED.has(task.status));
      }
      if (scope === 'tasks' || scope === 'all') {
        await Promise.all(state.tasks
          .filter((task) => ACTIVE.has(task.status) && Number.isInteger(task.downloadId))
          .map((task) => DownloaderKit.runtime.invoke(EXT.downloads.cancel, EXT.downloads, [task.downloadId]).catch(() => {})));
        state.tasks = scope === 'all' ? [] : state.tasks.filter((task) => task.status === 'completed');
      }
      if (scope === 'all') {
        const local = await DownloaderKit.runtime.storageGet(null, EXT);
        const keys = Object.keys(local || {}).filter((key) => key.startsWith('instagram-dl-'));
        if (keys.length) await DownloaderKit.runtime.invoke(EXT.storage.local.remove, EXT.storage.local, [keys]);
      } else {
        await save({ tasks: state.tasks, history: state.history });
      }
      notify(scope === 'history' || scope === 'all' ? 'history' : 'tasks'); return { ok: true };
    }
    if (type === 'INSTAGRAM_DL_QUEUE_ADD') {
      let added = 0; let skipped = 0; let duplicateCount = 0; let invalidCount = 0;
      const batchId = text(message.batchId, 80) || ('batch-' + Date.now().toString(36));
      const clientRequestId = text(message.clientRequestId, 120);
      const perItem = [];
      const rawInputs = Array.isArray(message.tasks) ? message.tasks : [];
      if (rawInputs.length > 200) {
        return { ok: false, errorCode: 'batch_too_large', error: await t('batchTooLarge') || 'At most 200 tasks per request', limit: 200, received: rawInputs.length };
      }
      const inputs = rawInputs;
      if (clientRequestId) {
        const prior = [...state.tasks, ...state.history].filter((item) => item.clientRequestId === clientRequestId);
        if (prior.length) {
          return {
            ok: true,
            batchId: prior[0].batchId || batchId,
            clientRequestId,
            added: 0,
            skipped: prior.length,
            duplicateCount: prior.length,
            invalidCount: 0,
            failed: 0,
            replayed: true,
            perItem: prior.map((item) => ({ id: item.id, mediaKey: item.downloadKey || downloadKeyOf(item), status: 'duplicate' })),
            tasks: state.tasks
          };
        }
      }
      const scopes = [...new Set(inputs.map((input) => text(input?.scopeKey, 80) || 'legacy'))];
      if (scopes.length > 1) {
        return { ok: false, errorCode: 'mixed_scope', error: await t('mixedScope') || 'Mixed account scopes in one batch are not allowed' };
      }
      const scopeForIndex = scopes[0] || 'legacy';
      const indexKeys = inputs
        .filter((input) => input?.forceDuplicate !== true)
        .map((input) => text(input?.downloadKey, 220) || downloadKeyOf(input))
        .filter(Boolean);
      const indexed = indexKeys.length
        ? await downloadIndexHas(indexKeys, scopeForIndex).catch(() => ({ keys: [] }))
        : { keys: [] };
      const indexedSet = new Set(indexed.keys || []);
      for (const input of inputs) {
        const task = normalizeTask({
          ...input,
          batchId: input?.batchId || batchId,
          clientRequestId: input?.clientRequestId || clientRequestId,
          saveMetadata: input?.saveMetadata === true || (input?.saveMetadata !== false && state.settings?.saveMetadata === true)
        });
        const mediaKey = task.downloadKey || downloadKeyOf(task);
        const duplicate = state.tasks.some((item) => item.id === task.id)
          || state.tasks.some((item) => !FINISHED.has(item.status) && sameMediaItem(item, task))
          || (!input?.forceDuplicate && state.history.some((item) => item.status === 'completed' && sameMediaItem(item, task)))
          || (!input?.forceDuplicate && indexedSet.has(mediaKey));
        if (!task.postId || !allowedMediaUrl(task.url)) {
          skipped += 1; invalidCount += 1;
          perItem.push({ id: task.id, mediaKey, status: 'invalid' });
          continue;
        }
        if (duplicate) {
          skipped += 1; duplicateCount += 1;
          perItem.push({ id: task.id, mediaKey, status: 'duplicate' });
          continue;
        }
        if (state.settings?.validateMedia === true) task.validateMedia = true;
        state.tasks.push(task); added += 1;
        perItem.push({ id: task.id, mediaKey, status: 'accepted' });
      }
      await save({ tasks: state.tasks }); notify();
      requestSchedule();
      return {
        ok: true,
        batchId,
        clientRequestId,
        added,
        skipped,
        duplicateCount,
        invalidCount,
        failed: 0,
        perItem,
        tasks: state.tasks
      };
    }
    if (type === 'INSTAGRAM_DL_QUEUE_RESOLVE') {
      const task = state.tasks.find((item) => item.id === text(message.id, 180));
      if (!task) throw new Error(await t('taskNotFound'));
      // A late page response must not restart a cancelled or finished task.
      if (FINISHED.has(task.status) || !canTransition(task, 'resolve')) return { ok: true, task };
      const wasPaused = task.status === 'paused';
      const url = text(message.url, 4000);
      const backups = [...new Set((Array.isArray(message.backupUrls) ? message.backupUrls : [])
        .map((value) => text(value, 4000))
        .filter((item) => item && item !== url && allowedMediaUrl(item)))].slice(0, 12);
      if (!allowedMediaUrl(url)) {
        task.status = wasPaused ? 'paused' : 'failed';
        task.error = await t('needReopen', { count: 1 });
        task.updatedAt = now();
        if (!wasPaused) state.history = appendHistory(state.history, task, 'failed', task.error);
      } else {
        task.url = url;
        task.primaryUrl = url;
        task.backupUrls = backups;
        task.backupIndex = 0;
        task.status = wasPaused ? 'paused' : 'waiting';
        task.error = '';
        task.updatedAt = now();
      }
      await save({ tasks: state.tasks, history: state.history }); notify(); requestSchedule();
      return { ok: true, task };
    }
    if (type === 'INSTAGRAM_DL_QUEUE_CONTROL') {
      const task = await control(state, text(message.id, 160), message.action);
      await save({ tasks: state.tasks }); notify(); requestSchedule();
      return { ok: true, task };
    }
    if (type === 'INSTAGRAM_DL_QUEUE_DELETE') {
      const id = text(message.id, 160);
      const task = state.tasks.find((item) => item.id === id);
      if (!task) throw new Error(await t('taskNotFound'));
      if (ACTIVE.has(task.status) && Number.isInteger(task.downloadId)) {
        await DownloaderKit.runtime.invoke(EXT.downloads.cancel, EXT.downloads, [task.downloadId]).catch(() => {});
      }
      state.tasks = state.tasks.filter((item) => item.id !== id);
      await save({ tasks: state.tasks });
      notify();
      requestSchedule();
      return { ok: true, tasks: state.tasks };
    }
    if (type === 'INSTAGRAM_DL_SHOW_DOWNLOAD') {
      const id = Number(message.downloadId);
      if (!Number.isInteger(id)) return { ok: false, errorCode: 'missing' };
      const item = (await DownloaderKit.runtime.invoke(EXT.downloads.search, EXT.downloads, [{ id }]).catch(() => []))[0];
      if (!ownedDownload(item)) return { ok: false, errorCode: 'missing' };
      if (item.exists === false) return { ok: false, errorCode: 'file_missing', error: 'file_missing', filename: item.filename || '' };
      if (typeof EXT.downloads.show === 'function') {
        await DownloaderKit.runtime.invoke(EXT.downloads.show, EXT.downloads, [id]);
      }
      return { ok: true, filename: item.filename || '', exists: item.exists !== false };
    }
    if (type === 'INSTAGRAM_DL_QUEUE_BULK') {
      const action = message.action;
      const ids = Array.isArray(message.ids) ? [...new Set(message.ids.map((id) => text(id, 180)).filter(Boolean))].slice(0, 200) : null;
      if (ids) {
        const verb = ['pause', 'resume', 'cancel', 'retry'].includes(action) ? action : '';
        if (!verb) throw new Error(await t('invalidBulkAction'));
        const results = [];
        for (const id of ids) {
          const task = state.tasks.find((item) => item.id === id);
          if (!task) {
            results.push({ id, ok: false, status: 'missing' });
            continue;
          }
          if (!canTransition(task, verb)) {
            results.push({ id, ok: false, status: 'not_applicable', taskStatus: task.status });
            continue;
          }
          try {
            await control(state, id, verb);
            results.push({ id, ok: true, status: 'accepted' });
          } catch (error) {
            results.push({ id, ok: false, status: 'failed', error: String(error?.message || error) });
          }
        }
        await save({ tasks: state.tasks });
        notify();
        requestSchedule();
        return { ok: true, results, failedIds: results.filter((item) => !item.ok).map((item) => item.id) };
      }
      if (!['pause-all', 'resume-all', 'cancel-waiting', 'cancel-all', 'retry-failed', 'clear-completed'].includes(action)) throw new Error(await t('invalidBulkAction'));
      migrateTaskQueues(state.tasks);
      const scope = message.queue === 'creator' || message.queue === 'current' || message.queue === 'video' ? (message.queue === 'video' ? 'current' : message.queue) : '';
      const results = [];
      for (const task of [...state.tasks]) {
        if (scope && task.queue !== scope) continue;
        try {
          if (action === 'pause-all' && canTransition(task, 'pause')) await control(state, task.id, 'pause');
          else if (action === 'resume-all' && canTransition(task, 'resume')) await control(state, task.id, 'resume');
          else if (action === 'cancel-waiting' && task.status === 'waiting') await control(state, task.id, 'cancel');
          else if (action === 'cancel-all' && canTransition(task, 'cancel')) await control(state, task.id, 'cancel');
          else if (action === 'retry-failed' && canTransition(task, 'retry')) await control(state, task.id, 'retry');
          else continue;
          results.push({ id: task.id, ok: true });
        } catch (error) {
          results.push({ id: task.id, ok: false, error: String(error?.message || error) });
        }
      }
      if (action === 'clear-completed') state.tasks = state.tasks.filter((task) => task.status !== 'completed' || (scope && task.queue !== scope));
      await save({ tasks: state.tasks }); notify(); requestSchedule();
      return { ok: true, tasks: state.tasks, results };
    }
    return undefined;
  }).then(respond, (error) => respond({ ok: false, error: String(error?.message || error) }));
  return true;
});

async function recoverAfterWorkerWake() {
  await reconcile();
  const state = await stored();
  const nextAt = state.tasks
    .map((task) => Number(task.retryAfter) || 0)
    .filter((at) => at > Date.now())
    .sort((a, b) => a - b)[0];
  if (nextAt) armRetrySchedule(nextAt);
}

EXT.runtime.onStartup?.addListener(() => { serial(holdIncompleteForStartup); });
EXT.runtime.onInstalled?.addListener((details) => {
  if (details?.reason === 'install') serial(reconcile);
  else if (details?.reason === 'update') serial(holdIncompleteForStartup);
});
EXT.storage.onChanged.addListener((changes, areaName) => {
  if (areaName === 'local' && changes?.[SETTINGS_KEY]) serial(schedule);
});
serial(recoverAfterWorkerWake);
